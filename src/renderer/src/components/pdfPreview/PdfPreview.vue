<template>
  <div
    ref="scrollerRef"
    class="mt-pdf-preview"
    data-testid="pdf-preview"
    tabindex="-1"
    @scroll.passive="onScroll"
    @click.capture="onClick"
    @mousedown.capture="onMouseDown"
    @wheel="onWheel"
  >
    <div
      v-if="message"
      class="mt-pdf-message"
    >
      {{ message }}
    </div>
  </div>
</template>

<script setup>
// The PDF of a LaTeX document, every page in one scrolling column.
//
// Props in, events out, nothing else: the same component is mounted beside
// the editor and alone in a window of its own, where the host relays all of
// it over IPC, so everything crossing the boundary is plain data.
//
//   props    pdfPath     the PDF in the build folder (its .synctex.gz beside it)
//            revision    goes up each time a build changes that PDF
//   emits    sync-click  { position: { page, x, y }, context }   on Cmd/Ctrl+click
//                        (position in the SyncTeX frame, see pageText.js;
//                        context the click context, see docs/dev/NEW_EDITOR.md;
//                        null when no word is near the click)
//   exposes  reveal({ boxes, context }, { flash })   scroll to and mark a place
//
// Pages are drawn only near the view. A rebuild opens the new PDF beside the
// shown one, draws the pages that will be in view, finds the word that was
// at the top of the view, and only then swaps the two in one frame: nothing
// flashes and the reader keeps their place even when the text above moved.

import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { locateOnPage } from 'common/latex/syncMatch'
import { contextOf, wordAt } from './pageText'
import { clampZoom, layOut, pagesInView, pagesToClear, placeOf, scrollForPlace, scrollToShow } from './layout'
import { openPdf, readWords, toPageRect, toPdfPosition } from './pdfDocument'

const props = defineProps({
  pdfPath: { type: String, default: '' },
  revision: { type: Number, default: 0 }
})
const emit = defineEmits(['sync-click'])

const ZOOM_KEY = 'mt-pdf-preview-zoom'
const FLASH_MS = 1600
const isMac = typeof process !== 'undefined' && process.platform === 'darwin'

const scrollerRef = ref(null)
const message = ref('')
let zoom = clampZoom(localStorage.getItem(ZOOM_KEY) ?? 1)

// The document shown: { path, opened, layout, sizer, pages: [{ el, drawn, task, scale }], words: Map, drawnOrder: [] }
let shown = null
// Increases with every load, so that a load overtaken by a newer one stops.
let loadToken = 0
// A reveal asked for before anything was shown.
let pendingReveal = null
let marker = null
// What the marker marks, to place it again after a relayout: { gen, index, target, caret }.
let markerPlace = null
let markerTimer = null

// ---------------------------------------------------------------------------
// Building and drawing pages

const makeSizer = (layout) => {
  const sizer = document.createElement('div')
  sizer.className = 'mt-pdf-sizer'
  sizer.style.height = `${layout.height}px`
  sizer.style.width = `${layout.width}px`
  return sizer
}

const placePage = (el, box) => {
  el.style.top = `${box.top}px`
  el.style.left = `${box.left}px`
  el.style.width = `${box.width}px`
  el.style.height = `${box.height}px`
  el.style.setProperty('--scale-factor', String(box.scale))
}

const buildGeneration = (path, opened, paneWidth) => {
  const layout = layOut(opened.sizes, paneWidth, zoom)
  const sizer = makeSizer(layout)
  const pages = layout.pages.map((box, index) => {
    const el = document.createElement('div')
    el.className = 'mt-pdf-page'
    el.dataset.page = String(index + 1)
    placePage(el, box)
    sizer.appendChild(el)
    return { el, drawn: false, drawing: null, scale: 0, canvas: null, textLayer: null }
  })
  return { path, opened, layout, sizer, pages, words: new Map(), drawnOrder: [] }
}

const destroyGeneration = (gen) => {
  if (!gen) return
  for (const page of gen.pages) if (page.drawing) page.drawing.cancel()
  gen.sizer.remove()
  gen.opened.close()
}

// Draw page `index` of `gen` at its current scale (canvas and text layer).
const drawPage = (gen, index) => {
  const page = gen.pages[index]
  const box = gen.layout.pages[index]
  if (page.drawn && page.scale === box.scale) return Promise.resolve()
  if (page.drawing && page.drawing.scale === box.scale) return page.drawing.promise
  if (page.drawing) page.drawing.cancel()

  const pdfPage = gen.opened.pages[index]
  const viewport = pdfPage.getViewport({ scale: box.scale })
  const ratio = window.devicePixelRatio || 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width * ratio)
  canvas.height = Math.floor(viewport.height * ratio)
  const renderTask = pdfPage.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null })
  const textDiv = document.createElement('div')
  textDiv.className = 'textLayer'
  const textLayer = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: textDiv, viewport })

  let cancelled = false
  const promise = Promise.all([renderTask.promise, textLayer.render()]).then(
    () => {
      if (cancelled) return
      // Swap in the new drawing only once it is complete, so a page drawn
      // again at a new zoom never shows blank.
      if (page.canvas) page.canvas.remove()
      if (page.textLayer) page.textLayer.remove()
      page.el.prepend(textDiv)
      page.el.prepend(canvas)
      page.canvas = canvas
      page.textLayer = textDiv
      page.drawn = true
      page.scale = box.scale
      page.drawing = null
      gen.drawnOrder = gen.drawnOrder.filter((i) => i !== index).concat(index)
    },
    (error) => {
      if (!cancelled && error?.name !== 'RenderingCancelledException') throw error
    }
  )
  page.drawing = {
    scale: box.scale,
    promise,
    cancel: () => {
      cancelled = true
      renderTask.cancel()
      textLayer.cancel()
      page.drawing = null
    }
  }
  return promise
}

const clearPage = (gen, index) => {
  const page = gen.pages[index]
  if (page.drawing) page.drawing.cancel()
  if (page.canvas) {
    // Free the canvas's memory now rather than at the next collection.
    page.canvas.width = 0
    page.canvas.height = 0
    page.canvas.remove()
  }
  if (page.textLayer) page.textLayer.remove()
  page.canvas = null
  page.textLayer = null
  page.drawn = false
  page.scale = 0
  gen.drawnOrder = gen.drawnOrder.filter((i) => i !== index)
}

// Draw the pages in and near the view of `gen` at `scrollTop`; clear far ones.
const drawInView = (gen, scrollTop) => {
  const scroller = scrollerRef.value
  if (!gen || !scroller) return Promise.resolve()
  const range = pagesInView(gen.layout, scrollTop, scroller.clientHeight, 1)
  const drawing = []
  if (range) {
    // The pages actually visible first, then those around them.
    const visible = pagesInView(gen.layout, scrollTop, scroller.clientHeight, 0) || range
    for (let i = visible[0]; i <= visible[1]; i++) drawing.push(drawPage(gen, i))
    for (let i = range[0]; i <= range[1]; i++) if (i < visible[0] || i > visible[1]) drawPage(gen, i).catch(() => {})
  }
  for (const index of pagesToClear(gen.drawnOrder, range)) clearPage(gen, index)
  return Promise.all(drawing)
}

// ---------------------------------------------------------------------------
// Loading, and keeping the reader's place across a rebuild

// The word at the top of the view, and how far below the view's top it is.
const topWord = async (gen, scrollTop) => {
  const place = placeOf(gen.layout, scrollTop)
  if (!place) return null
  for (let index = place.page; index < Math.min(gen.pages.length, place.page + 2); index++) {
    const words = await wordsOf(gen, index)
    const pdfPage = gen.opened.pages[index]
    const viewport = pdfPage.getViewport({ scale: gen.layout.pages[index].scale })
    const pageTop = gen.layout.pages[index].top
    for (let w = 0; w < words.length; w++) {
      const rect = toPageRect(pdfPage, viewport, words[w])
      if (pageTop + rect.top >= scrollTop) {
        return { page: index, context: contextOf(words, w, 0), below: pageTop + rect.top - scrollTop }
      }
    }
  }
  return null
}

// Where the word of `topWord` is in `gen`, as the scroll position that puts it as far below the top.
const scrollForWord = async (gen, anchor) => {
  const near = []
  for (let index = Math.max(0, anchor.page - 1); index <= Math.min(gen.pages.length - 1, anchor.page + 1); index++) {
    near.push(...(await wordsOf(gen, index)))
  }
  const found = locateOnPage(near, anchor.context)
  if (!found) return null
  const index = near[found.index].page - 1
  const pdfPage = gen.opened.pages[index]
  const viewport = pdfPage.getViewport({ scale: gen.layout.pages[index].scale })
  const rect = toPageRect(pdfPage, viewport, near[found.index])
  return Math.max(0, gen.layout.pages[index].top + rect.top - anchor.below)
}

const wordsOf = (gen, index) => {
  if (!gen.words.has(index)) gen.words.set(index, readWords(gen.opened.pages[index]))
  return gen.words.get(index)
}

// Longest wait for the pages in view before a rebuilt PDF is swapped in anyway.
const SWAP_WAIT_MS = 2000

const load = async () => {
  const token = ++loadToken
  const scroller = scrollerRef.value
  const path = props.pdfPath
  if (!path) {
    destroyGeneration(shown)
    shown = null
    message.value = ''
    return
  }
  let opened
  try {
    opened = await openPdf(path)
  } catch (error) {
    if (token !== loadToken) return
    message.value = `Could not open ${path}: ${error.message}`
    return
  }
  if (token !== loadToken || !scrollerRef.value) {
    opened.close()
    return
  }
  message.value = ''

  const old = shown && shown.path === path ? shown : null
  const gen = buildGeneration(path, opened, scroller.clientWidth)
  let scrollTop = 0
  if (old) {
    // Where the reader was: by the word at the top of the view, else by page.
    const anchor = await topWord(old, scroller.scrollTop).catch(() => null)
    const byWord = anchor && (await scrollForWord(gen, anchor).catch(() => null))
    if (token !== loadToken) {
      destroyGeneration(gen)
      return
    }
    scrollTop = byWord ?? scrollForPlace(gen.layout, placeOf(old.layout, scroller.scrollTop))
  }

  // Draw the new pages out of sight, then swap.
  gen.sizer.classList.add('mt-pdf-preparing')
  scroller.appendChild(gen.sizer)
  await Promise.race([drawInView(gen, scrollTop).catch(() => {}), new Promise((resolve) => setTimeout(resolve, SWAP_WAIT_MS))])
  if (token !== loadToken) {
    destroyGeneration(gen)
    return
  }
  const previous = shown
  shown = gen
  gen.sizer.classList.remove('mt-pdf-preparing')
  if (previous) destroyGeneration(previous)
  scroller.scrollTop = scrollTop
  drawInView(gen, scroller.scrollTop).catch(() => {})
  if (marker && previous) removeMarker()
  if (pendingReveal) {
    const { request, options, resolve } = pendingReveal
    pendingReveal = null
    reveal(request, options).then(resolve)
  }
}

// ---------------------------------------------------------------------------
// Zoom and resizing

// Lay the shown document out again (new width or zoom), keeping the point
// at `anchorY` (pixels from the view's top) where it is.
const relayout = (anchorY = 0) => {
  const scroller = scrollerRef.value
  if (!shown || !scroller) return
  const before = placeOf(shown.layout, scroller.scrollTop + anchorY)
  shown.layout = layOut(shown.opened.sizes, scroller.clientWidth, zoom)
  shown.sizer.style.height = `${shown.layout.height}px`
  shown.sizer.style.width = `${shown.layout.width}px`
  shown.layout.pages.forEach((box, index) => placePage(shown.pages[index].el, box))
  scroller.scrollTop = scrollForPlace(shown.layout, before) - anchorY
  drawInView(shown, scroller.scrollTop).catch(() => {})
  if (marker) placeMarker()
}

const setZoom = (value, anchorY) => {
  const next = clampZoom(value)
  if (next === zoom) return
  zoom = next
  localStorage.setItem(ZOOM_KEY, String(zoom))
  relayout(anchorY)
}

// Cmd/Ctrl+wheel (and a trackpad pinch, which arrives as Ctrl+wheel) zooms
// about the pointer.
const onWheel = (event) => {
  if (!(event.ctrlKey || (isMac && event.metaKey))) return
  event.preventDefault()
  const anchorY = event.clientY - scrollerRef.value.getBoundingClientRect().top
  setZoom(zoom * Math.exp(-event.deltaY * 0.002), anchorY)
}

let resizeObserver = null
let resizeTimer = null
let lastWidth = 0

// ---------------------------------------------------------------------------
// Scrolling

let scrollFrame = 0
const onScroll = () => {
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    if (shown) drawInView(shown, scrollerRef.value.scrollTop).catch(() => {})
  })
}

// ---------------------------------------------------------------------------
// Sync: Cmd/Ctrl+click to the source, reveal from the source

const isSyncClick = (event) => event.button === 0 && (isMac ? event.metaKey : event.ctrlKey) && !event.altKey

// A sync click must not start a text selection.
const onMouseDown = (event) => {
  if (isSyncClick(event)) event.preventDefault()
}

const onClick = async (event) => {
  if (!isSyncClick(event) || !shown) return
  event.preventDefault()
  event.stopPropagation()
  const pageEl = event.target.closest && event.target.closest('.mt-pdf-page')
  if (!pageEl) return
  const gen = shown
  const index = Number(pageEl.dataset.page) - 1
  const rect = pageEl.getBoundingClientRect()
  const pdfPage = gen.opened.pages[index]
  const viewport = pdfPage.getViewport({ scale: gen.layout.pages[index].scale })
  const position = toPdfPosition(pdfPage, viewport, event.clientX - rect.left, event.clientY - rect.top)
  let context = null
  try {
    const words = await wordsOf(gen, index)
    const hit = wordAt(words, position.x, position.y)
    if (hit) {
      context = contextOf(words, hit.index, hit.offset)
      if (words[hit.index].inForm) context.figure = true
    }
  } catch {
    // The page's words could not be read: SyncTeX's line alone will have to do.
    context = null
  }
  if (gen === shown) emit('sync-click', { position, context })
}

const removeMarker = () => {
  clearTimeout(markerTimer)
  if (marker) marker.remove()
  marker = null
  markerPlace = null
}

// Size and place the marker on its page at the page's current scale.
const placeMarker = () => {
  if (!marker || !markerPlace || markerPlace.gen !== shown) return
  const { gen, index, target, caret } = markerPlace
  const pdfPage = gen.opened.pages[index]
  const viewport = pdfPage.getViewport({ scale: gen.layout.pages[index].scale })
  const rect = toPageRect(pdfPage, viewport, target)
  marker.style.left = `${rect.left}px`
  marker.style.top = `${rect.top}px`
  marker.style.width = `${rect.width}px`
  marker.style.height = `${rect.height}px`
  const bar = marker.firstChild
  if (bar && caret !== null) {
    const at = toPageRect(pdfPage, viewport, { x: caret, y: target.y, width: 0, height: target.height })
    bar.style.left = `${at.left - rect.left}px`
  }
}

/**
 * Scroll to a place in the PDF and mark it.
 *
 * @param {{boxes: Array<{page, x, y, width, height}>, context?: object}} request
 *   `boxes` from sourceToPdf (the source line's printed lines), `context`
 *   from contextAtSource (the caret's words), to find the exact word.
 * @param {{flash?: boolean}} [options] `flash`: mark for a moment, then fade.
 * @returns {Promise<{found: boolean}>} `found` false when the context's words
 *   were not on the page and the first box is shown instead.
 */
const reveal = async (request, options = {}) => {
  const boxes = (request && request.boxes) || []
  if (!boxes.length) return { found: false }
  if (!shown) {
    return new Promise((resolve) => {
      if (pendingReveal) pendingReveal.resolve({ found: false })
      pendingReveal = { request, options, resolve }
    })
  }
  const gen = shown
  const pageNumbers = [...new Set(boxes.map((box) => box.page))].filter((n) => n >= 1 && n <= gen.pages.length)
  if (!pageNumbers.length) return { found: false }
  let located = null
  if (request.context) {
    const words = []
    for (const n of pageNumbers) words.push(...(await wordsOf(gen, n - 1)))
    located = locateOnPage(words, request.context, boxes)
  }
  if (gen !== shown) return { found: false }
  const target = located || boxes[0]
  const index = target.page - 1
  const pdfPage = gen.opened.pages[index]
  const viewport = pdfPage.getViewport({ scale: gen.layout.pages[index].scale })
  const rect = toPageRect(pdfPage, viewport, target)
  const scroller = scrollerRef.value
  const pageBox = gen.layout.pages[index]
  scroller.scrollTop = scrollToShow({ top: pageBox.top + rect.top, height: rect.height }, scroller.scrollTop, scroller.clientHeight)
  const left = pageBox.left + rect.left
  if (left < scroller.scrollLeft || left + rect.width > scroller.scrollLeft + scroller.clientWidth) {
    scroller.scrollLeft = Math.max(0, left - scroller.clientWidth / 3)
  }
  drawInView(gen, scroller.scrollTop).catch(() => {})

  removeMarker()
  marker = document.createElement('div')
  marker.className = located ? 'mt-pdf-mark' : 'mt-pdf-mark mt-pdf-mark-line'
  if (located) {
    const bar = document.createElement('div')
    bar.className = 'mt-pdf-caret'
    marker.appendChild(bar)
  }
  markerPlace = { gen, index, target, caret: located ? located.caret : null }
  placeMarker()
  gen.pages[index].el.appendChild(marker)
  if (options.flash) {
    marker.classList.add('mt-pdf-flash')
    markerTimer = setTimeout(removeMarker, FLASH_MS)
  }
  return { found: Boolean(located) }
}

defineExpose({ reveal })

// ---------------------------------------------------------------------------

watch(
  () => [props.pdfPath, props.revision],
  ([path], [oldPath] = []) => {
    if (path !== oldPath && shown) {
      // Another document: start from its top.
      destroyGeneration(shown)
      shown = null
      removeMarker()
    }
    load()
  }
)

onMounted(() => {
  const scroller = scrollerRef.value
  lastWidth = scroller.clientWidth
  resizeObserver = new ResizeObserver(() => {
    if (scroller.clientWidth === lastWidth) {
      if (shown) drawInView(shown, scroller.scrollTop).catch(() => {})
      return
    }
    lastWidth = scroller.clientWidth
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => relayout(0), 80)
  })
  resizeObserver.observe(scroller)
  load()
})

onBeforeUnmount(() => {
  loadToken++
  resizeObserver?.disconnect()
  clearTimeout(resizeTimer)
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  removeMarker()
  destroyGeneration(shown)
  shown = null
  if (pendingReveal) pendingReveal.resolve({ found: false })
  pendingReveal = null
})
</script>

<style>
.mt-pdf-preview {
  position: relative;
  height: 100%;
  width: 100%;
  overflow: auto;
  background: var(--pdfPreviewBgColor, #d6d6d8);
  outline: none;
  /* Room for the scrollbar from the start: when it appeared with the first
     pages, the pane got narrower, laid itself out again and dropped a mark
     made in that moment. */
  scrollbar-gutter: stable;
}

.mt-pdf-message {
  padding: 16px;
  color: var(--editorColor60, #666);
  font-size: 13px;
}

.mt-pdf-sizer {
  position: relative;
}

/* A rebuilt PDF being drawn, out of sight until it is swapped in. */
.mt-pdf-sizer.mt-pdf-preparing {
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  pointer-events: none;
}

.mt-pdf-page {
  position: absolute;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  --user-unit: 1;
  --total-scale-factor: calc(var(--scale-factor) * var(--user-unit));
  --scale-round-x: 1px;
  --scale-round-y: 1px;
}

.mt-pdf-page > canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

/* pdf.js's text layer (from pdfjs-dist/web/pdf_viewer.css): transparent text
   over the canvas, for selecting and copying. */
.mt-pdf-page .textLayer {
  position: absolute;
  text-align: initial;
  inset: 0;
  overflow: clip;
  opacity: 1;
  line-height: 1;
  letter-spacing: normal;
  word-spacing: normal;
  text-size-adjust: none;
  forced-color-adjust: none;
  transform-origin: 0 0;
  caret-color: CanvasText;
  z-index: 0;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size));
}

.mt-pdf-page .textLayer :is(span, br) {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  transform-origin: 0% 0%;
  user-select: text;
}

.mt-pdf-page .textLayer > :not(.markedContent),
.mt-pdf-page .textLayer .markedContent span:not(.markedContent) {
  z-index: 1;
  --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height));
  --scale-x: 1;
  --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
}

.mt-pdf-page .textLayer .markedContent {
  display: contents;
}

.mt-pdf-page .textLayer ::selection {
  background: color-mix(in srgb, AccentColor, transparent 60%);
  color: transparent;
}

.mt-pdf-page .textLayer br::selection {
  background: transparent;
}

.mt-pdf-page .textLayer .endOfContent {
  display: block;
  position: absolute;
  inset: 100% 0 0;
  z-index: 0;
  cursor: default;
  user-select: none;
}

/* The place a reveal marks: the word, and a caret at the exact character. */
.mt-pdf-mark {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border-radius: 2px;
  background: rgba(255, 196, 0, 0.35);
}

.mt-pdf-mark.mt-pdf-mark-line {
  background: rgba(255, 196, 0, 0.18);
}

.mt-pdf-caret {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 2px;
  margin-left: -1px;
  background: rgba(220, 60, 0, 0.9);
}

.mt-pdf-mark.mt-pdf-flash {
  animation: mt-pdf-flash 1600ms ease-out forwards;
}

@keyframes mt-pdf-flash {
  0%,
  60% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
</style>
