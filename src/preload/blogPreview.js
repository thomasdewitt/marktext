// Preload of the blog preview: the <webview> that shows a paired .html page
// (see src/main/blogPreview and src/renderer/src/components/blogPreview).
//
// It runs sandboxed and in an isolated world, so the page's own scripts can
// see neither it nor Electron. Its one channel is to the window that hosts
// the webview: `sendToHost` out, `reveal`, `restore` and `patch` in. Nothing it does is written
// anywhere; the mark and the kept scroll place live only in the loaded page.
//
// Sync with the note works on the article's text as the reader sees it
// (src/common/blogSync): a modified click sends the words around the place
// clicked, and a reveal brings the words around the editor's caret, which
// are looked for here.

import { ipcRenderer } from 'electron'
import { bodyElements, contextAtIndex, indexAtPoint, pointAtIndex, readPage } from '../common/blogSync/page'
import { pageIndexOfContext } from '../common/blogSync/match'
import { PLACEHOLDER } from '../common/latex/syncMatch'
import { pagePatcher } from './patchPage'

const isMac = process.platform === 'darwin'

// --- The article's text --------------------------------------------------------

// The page title, then the article body's top-level elements: what sync reads.
const articleElements = () => {
  const title = document.querySelector('.article-title')
  const body = bodyElements(document.querySelector('.body.markup'))
  return title ? [title, ...body] : body
}

// The text as last read (see readPage), until the article changes: the
// site's scripts add to it after load (footnote tooltips, for one).
let article = null
const changes = new MutationObserver(() => {
  article = null
})
const currentPage = () => {
  if (article) return article
  article = readPage(articleElements())
  changes.disconnect()
  for (const root of [document.querySelector('.article-title'), document.querySelector('.body.markup')]) {
    if (root) changes.observe(root, { childList: true, subtree: true, characterData: true })
  }
  return article
}

// A DOM range over [from, to) of the page's text; a placeholder's element is
// taken whole.
const rangeOf = (page, from, to) => {
  const start = pointAtIndex(page, from)
  const last = pointAtIndex(page, Math.max(from, to - 1))
  if (!start || !last) return null
  const range = document.createRange()
  if (start.generated) range.setStartBefore(start.node)
  else range.setStart(start.node, start.offset)
  if (last.generated) range.setEndAfter(last.node)
  else range.setEnd(last.node, Math.min(last.offset + (to > from ? 1 : 0), last.node.nodeValue.length))
  return range
}

const isEmpty = (rect) => !rect || (rect.width === 0 && rect.height === 0)

// Where the caret at `index` is drawn, in the window: `{ left, top, height }`.
const caretRect = (page, index) => {
  const point = pointAtIndex(page, index)
  if (!point) return null
  if (point.generated) return point.node.getBoundingClientRect()
  const after = rangeOf(page, index, index + 1)
  const next = after && after.getBoundingClientRect()
  if (!isEmpty(next) && page.text[index] !== '\n') return { left: next.left, top: next.top, height: next.height }
  const before = index > 0 ? rangeOf(page, index - 1, index) : null
  const previous = before && before.getBoundingClientRect()
  if (!isEmpty(previous)) return { left: previous.right, top: previous.top, height: previous.height }
  return isEmpty(next) ? null : { left: next.left, top: next.top, height: next.height }
}

// --- Click to source -----------------------------------------------------------

// Cmd-click (macOS) or Ctrl-click in the article sends the words around the
// place clicked; the editor puts its caret there. On a footnote number or a
// picture, the place is that element. Capturing, and cancelling the click,
// keeps a modified click on a link from following it.
window.addEventListener(
  'click',
  (event) => {
    const modified = isMac ? event.metaKey : event.ctrlKey
    if (!modified || event.button !== 0) return
    if (!articleElements().some((element) => element.contains(event.target))) return
    event.preventDefault()
    event.stopPropagation()

    const page = currentPage()
    const generated = event.target.closest && event.target.closest('img, .footnote-ref')
    let index = -1
    if (generated) {
      index = indexAtPoint(page, generated, 0)
    } else {
      const range = document.caretRangeFromPoint(event.clientX, event.clientY)
      if (range) index = indexAtPoint(page, range.startContainer, range.startOffset)
    }
    const context = index === -1 ? null : contextAtIndex(page, index)
    if (context) ipcRenderer.sendToHost('go-to-source', { context })
  },
  true
)

// --- Reveal a place --------------------------------------------------------------

// The mark looks like the PDF pane's: the word in yellow with a red caret bar
// in it, held for a moment and then faded.
const MARK_MS = 1600
const WORD_COLOUR = 'rgba(255, 196, 0, 0.35)'
const CARET_COLOUR = 'rgba(220, 60, 0, 0.9)'
let marks = []
let markTimer = null

const clearMarks = () => {
  clearTimeout(markTimer)
  for (const mark of marks) mark.remove()
  marks = []
}

// A box over a rect of the window, placed in the document so that it scrolls with it.
const addBox = (rect, colour) => {
  const box = document.createElement('div')
  Object.assign(box.style, {
    position: 'absolute',
    left: `${rect.left + window.scrollX}px`,
    top: `${rect.top + window.scrollY}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    borderRadius: '2px',
    background: colour,
    pointerEvents: 'none',
    zIndex: '2147483647'
  })
  box.dataset.mtMark = ''
  document.documentElement.appendChild(box)
  box.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: MARK_MS, easing: 'ease-out', fill: 'forwards' })
  marks.push(box)
}

// The rects of a range, one per line it covers (KaTeX's nested boxes give many).
const lineRects = (range) => {
  const lines = []
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top)
  for (const r of rects) {
    const middle = (r.top + r.bottom) / 2
    const line = lines.find((l) => middle >= l.top && middle <= l.bottom)
    if (line) {
      line.left = Math.min(line.left, r.left)
      line.right = Math.max(line.right, r.right)
      line.top = Math.min(line.top, r.top)
      line.bottom = Math.max(line.bottom, r.bottom)
    } else {
      lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })
    }
  }
  return lines.map((l) => ({ left: l.left, top: l.top, width: l.right - l.left, height: l.bottom - l.top }))
}

const isWordChar = (c) => /[\p{L}\p{N}\p{M}]/u.test(c)

// Scroll so that a rect of the window is in its middle part, unless it is there already.
const bringIntoView = (rect) => {
  const height = window.innerHeight
  if (rect.top >= height * 0.15 && rect.top + rect.height <= height * 0.85) return
  window.scrollTo(window.scrollX, window.scrollY + rect.top - height / 3)
}

/** Mark the place at `index` of the page's text and bring it into view. */
const markPlace = (page, index) => {
  clearMarks()
  let shown = null
  if (page.text[index] === PLACEHOLDER) {
    // A footnote number or a picture: the element.
    const range = rangeOf(page, index, index + 1)
    const rects = range ? lineRects(range) : []
    for (const rect of rects) addBox(rect, WORD_COLOUR)
    shown = rects[0] || null
  } else {
    let start = index
    let end = index
    while (start > 0 && isWordChar(page.text[start - 1])) start--
    while (end < page.text.length && isWordChar(page.text[end])) end++
    const range = end > start ? rangeOf(page, start, end) : null
    if (range) for (const rect of lineRects(range)) addBox(rect, WORD_COLOUR)
    const caret = caretRect(page, index)
    if (caret) {
      addBox({ left: caret.left - 1, top: caret.top - 2, width: 2, height: caret.height + 4 }, CARET_COLOUR)
      shown = caret
    }
  }
  markTimer = setTimeout(clearMarks, MARK_MS)
  if (shown) bringIntoView(shown)
}

ipcRenderer.on('reveal', (_event, target) => {
  // A scroll asked for on purpose: the place kept from before a reload must
  // not pull the page back (see below).
  userScrolled = true
  const page = currentPage()
  const found = target && target.context ? pageIndexOfContext(page, target.context) : null
  if (found) markPlace(page, found.index)
  ipcRenderer.sendToHost('revealed', { found: Boolean(found) })
})

// --- A newer version of the page, without a reload -----------------------------

// The page as parsed, before its deferred scripts run.
let patcher = null
document.addEventListener('readystatechange', () => {
  if (document.readyState === 'interactive') patcher = pagePatcher(document)
})

// Answers `patched` with whether the page now shows what `url` holds; if not,
// the host loads it again. The browser keeps the reader's place meanwhile
// (scroll anchoring).
ipcRenderer.on('patch', async (_event, { id, url }) => {
  let done = false
  try {
    const response = await fetch(url)
    done = Boolean(patcher) && response.ok && patcher.patch(await response.text())
  } catch (error) {
    console.warn('Blog preview: the page is loaded again:', error)
  }
  ipcRenderer.sendToHost('patched', { id, done })
})

// --- Keeping the place across reloads -----------------------------------------

// The preview loads the page again whenever there is something new to show,
// in a second webview behind this one (see BlogPreview.vue). Chromium's own
// restoring of the scroll offset is turned off; this keeps the same
// character at the same height instead, which differs when the edit added,
// removed or resized something above it. The place is the words around the
// first character in view (found again the way a reveal is) and its distance
// from the window's top. It is reported to the host as the reader scrolls
// (`place`), and handed to the page loading behind (`restore`); it is also
// kept per page in sessionStorage (which lives as long as the webview), for a
// return to a page after another one. Above the article (the site's header)
// the offset itself is kept.
//
// The page loading behind reports `loaded` once it has loaded and painted,
// is then sent the place to `restore`, and reports `ready` when it shows it
// and its own transitions have finished.
history.scrollRestoration = 'manual'
const scrollKey = () => `mt-blog-preview-scroll:${location.pathname}`

// For a moment after a load, or after a place is handed over, the layout may
// still be settling (images, fonts, plots), and the place is put right again
// whenever it changes.
const RESTORE_TIME = 600
let restoring = sessionStorage.getItem(scrollKey()) !== null
let restoreEnd = null
let userScrolled = false

// The first character in view, read along the article's left edge.
const placeInView = () => {
  const elements = articleElements()
  if (!elements.length || elements[0].getBoundingClientRect().top >= 0) return { y: window.scrollY }
  const page = currentPage()
  const left = Math.max(0, elements[0].getBoundingClientRect().left + 2)
  for (const y of [2, 12, 30, 60, 120]) {
    const range = document.caretRangeFromPoint(left, y)
    const index = range ? indexAtPoint(page, range.startContainer, range.startOffset) : -1
    const rect = index === -1 ? null : caretRect(page, index)
    if (rect) return { context: contextAtIndex(page, index), dy: rect.top, y: window.scrollY }
  }
  return { y: window.scrollY }
}

const saveScroll = () => {
  if (restoring && !userScrolled) return
  const place = placeInView()
  sessionStorage.setItem(scrollKey(), JSON.stringify(place))
  ipcRenderer.sendToHost('place', place)
}

const restoreScroll = () => {
  if (userScrolled) return
  let place
  try {
    place = JSON.parse(sessionStorage.getItem(scrollKey()))
  } catch {
    return
  }
  if (!place) return
  let y = place.y
  if (place.context) {
    const page = currentPage()
    const found = pageIndexOfContext(page, place.context)
    const rect = found && caretRect(page, found.index)
    if (rect) y = window.scrollY + rect.top - place.dy
  }
  if (Math.abs(window.scrollY - y) > 1) window.scrollTo(window.scrollX, y)
}

const settling = new ResizeObserver(() => {
  if (restoring) restoreScroll()
})
// Keep the place for RESTORE_TIME from now.
const keepPlace = () => {
  restoring = true
  settling.observe(document.documentElement)
  clearTimeout(restoreEnd)
  restoreEnd = setTimeout(() => {
    restoring = false
    settling.disconnect()
  }, RESTORE_TIME)
}

const frames = (n) =>
  new Promise((resolve) => {
    const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve())
    step()
  })

// Transitions the page's own scripts start on a load or a scroll (a header
// that hides as the page scrolls down, say) run their course, for at most
// `limit` ms, so that the page is shown as it will stay.
const animationsDone = async (limit) => {
  const end = performance.now() + limit
  for (;;) {
    const running = document
      .getAnimations()
      .filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity)
    const left = end - performance.now()
    if (!running.length || left <= 0) return
    await Promise.race([
      Promise.all(running.map((a) => a.finished.catch(() => {}))),
      new Promise((resolve) => setTimeout(resolve, left))
    ])
    await frames(1)
  }
}

// Stop restoring once the reader scrolls by hand (or asks for a place to be shown).
for (const type of ['wheel', 'keydown', 'mousedown', 'touchstart']) {
  window.addEventListener(type, () => { userScrolled = true }, { capture: true, passive: true })
}
window.addEventListener('pagehide', saveScroll)
window.addEventListener('scroll', () => {
  if (restoring && !userScrolled) return
  // Debounced, so a page that is closed rather than reloaded keeps its place too.
  clearTimeout(saveScroll.timer)
  saveScroll.timer = setTimeout(saveScroll, 100)
}, { passive: true })

document.addEventListener('DOMContentLoaded', () => {
  restoreScroll()
  if (restoring) settling.observe(document.documentElement)
})
window.addEventListener('load', async () => {
  restoreScroll()
  if (restoring) keepPlace()
  await document.fonts.ready
  await frames(2)
  ipcRenderer.sendToHost('loaded')
})

ipcRenderer.on('restore', async (_event, place) => {
  if (place) sessionStorage.setItem(scrollKey(), JSON.stringify(place))
  keepPlace()
  restoreScroll()
  await frames(2)
  await animationsDone(800)
  restoreScroll()
  await frames(1)
  ipcRenderer.sendToHost('ready')
})
