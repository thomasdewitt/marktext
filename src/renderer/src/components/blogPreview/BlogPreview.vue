<template>
  <div class="blog-preview">
    <div ref="hostRef" class="blog-preview-page"></div>
    <div v-if="held" class="blog-preview-hint">{{ t('blogPreview.pageNotUpdated') }}</div>
  </div>
</template>

<script setup>
// A blog post's page, in a <webview> (see src/main/blogPreview for how it is
// served and locked down, and src/preload/blogPreview.js for the script that
// runs in it). After every write of the page, and whenever the note's unsaved
// text is there to show (`revision`), what changed in it is put into the page
// on show, whose plots and animations go on (src/preload/patchPage.js). It is
// loaded again when that cannot be done, and when the page or a file next to
// it changes on disk (see src/main/blogPreview/watchPage.js).
// It reports modified clicks (`go-to-source`, with the words around the
// place clicked) and shows the place it is asked for (`reveal`); see
// components/preview/blogSync.js.
//
// A reload is not seen: the page is loaded again in a second webview behind
// the one on show, which puts the reader's place (the text at the top of the
// view) where it was and paints; then the two change places. So the old page
// stays on screen until the new one is ready, with no blank frame between
// them, and a plot far from the edit is not seen to start again.
//
// It reads nothing but its props, so the same component serves beside the
// editor and in the preview's own window (see ../preview/PreviewPane.vue).

import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import log from 'electron-log'
import notice from '@/services/notification'
import { BLOG_PREVIEW_PARTITION } from 'common/blogPreview'
import { createIpcRegistry } from '../../util/ipcSubscriptions'

const props = defineProps({
  // The page to show. Null keeps the last one (its tab is not in front).
  htmlPath: { type: String, default: null },
  // Changes when there is something new to show: the page was written, or
  // the note's unsaved text was rendered for it.
  revision: { type: Number, default: 0 },
  // The page is behind the note: a write is being held back. The page is
  // then shown as it is on disk, without the note's unsaved text.
  held: { type: Boolean, default: false }
})
// A modified click in the page: `{ context }`, the words around the place clicked.
const emit = defineEmits(['go-to-source'])

const { t } = useI18n()

// How long a page loading behind the one on show may take before it is shown
// anyway (a plot that never finishes loading, say), and how long after it
// has put the place right.
const LOAD_WAIT_MS = 6000
const READY_WAIT_MS = 1500
// How long the page may take to answer that it was patched.
const PATCH_WAIT_MS = 2000

const hostRef = ref(null)
// The webviews, as { el, ready, attached, settled, timer }: `ready` between
// dom-ready and the next navigation (it can take messages), `attached` after
// its first dom-ready (it can be navigated with loadURL).
let front = null // on show
let back = null // loading behind it
// A reload was asked for while one was loading behind: another follows it.
let again = false
// The patch the page on show is making, as { id, timer }, and whether another is to follow it.
let patching = null
let patchAgain = false
let patches = 0
let shownPath = null
// The page's URL; with `?unsaved` it has the note's unsaved text, if any.
let pageUrl = null
const urlToShow = () => (props.held ? pageUrl : `${pageUrl}?unsaved`)
// The reader's place in the page on show, as its preload last reported it.
let place = null
// A reveal asked for before the page was ready.
let pendingReveal = null
// The page on show was to be reloaded while it was still loading.
let isStale = false
// When the page last started loading: files changed before then are in it.
let loadedAt = 0
const ipc = createIpcRegistry()

// Load another page in a webview. A load that the next page or a reload
// replaces ends with ERR_ABORTED, which is expected here; through the `src`
// attribute Electron reports that as an error, so loadURL is used wherever
// the webview allows it.
const navigate = (view, url) => {
  if (!view.attached) {
    view.el.src = url
    return
  }
  view.el.loadURL(url).catch((error) => {
    if (!/ERR_ABORTED|\(-3\)/.test(String(error))) {
      log.warn(`Blog preview: ${url} did not load: ${error}`)
    }
  })
}

const showPendingReveal = () => {
  if (pendingReveal && front && front.ready) {
    front.el.send('reveal', pendingReveal)
    pendingReveal = null
  }
}

// The webview behind has loaded: it is given the place to restore, and is
// shown once it reports that it has (or a moment later regardless).
const settleBack = (view) => {
  if (view !== back || view.settled) return
  view.settled = true
  clearTimeout(view.timer)
  view.el.send('restore', place)
  view.timer = setTimeout(() => swap(view), READY_WAIT_MS)
}

const swap = (view) => {
  if (view !== back) return
  clearTimeout(view.timer)
  const old = front
  front = back
  back = null
  front.el.classList.remove('behind')
  old.el.remove()
  showPendingReveal()
  if (again) {
    again = false
    reload()
  }
}

const onDomReady = (view) => {
  view.attached = true
  if (view === back) {
    view.ready = true
    view.timer = setTimeout(() => settleBack(view), LOAD_WAIT_MS)
    return
  }
  if (view !== front) return
  if (isStale) {
    isStale = false
    navigate(view, urlToShow())
    return
  }
  view.ready = true
  showPendingReveal()
}

const onMessage = (view, channel, payload) => {
  if (view === back) {
    if (channel === 'loaded') settleBack(view)
    else if (channel === 'ready') swap(view)
    return
  }
  if (view !== front) return
  if (channel === 'go-to-source') {
    emit('go-to-source', payload)
  } else if (channel === 'revealed' && !payload.found) {
    notice.notify({ title: '', message: t('blogPreview.notOnPage'), type: 'warning', time: 2500 })
  } else if (channel === 'place') {
    place = payload
  } else if (channel === 'patched' && patching && payload.id === patching.id) {
    patchOver(payload.done)
  }
}

const createView = (url, behind) => {
  // Made by hand rather than in the template: the partition must be set
  // before the webview first navigates. The main process enforces the rest
  // of its preferences whatever is asked for here.
  const el = document.createElement('webview')
  el.setAttribute('partition', BLOG_PREVIEW_PARTITION)
  el.setAttribute('webpreferences', 'contextIsolation=yes, sandbox=yes')
  el.setAttribute('src', url)
  if (behind) el.classList.add('behind')
  const view = { el, ready: false, attached: false, settled: false, timer: null }
  el.addEventListener('did-start-navigation', ({ isMainFrame, isInPlace }) => {
    if (isMainFrame && !isInPlace) view.ready = false
  })
  el.addEventListener('dom-ready', () => onDomReady(view))
  el.addEventListener('ipc-message', ({ channel, args }) => onMessage(view, channel, args[0]))
  el.addEventListener('did-fail-load', ({ errorCode, errorDescription, validatedURL, isMainFrame }) => {
    // -3 is an aborted load: a reload or another page replaced it.
    if (isMainFrame && errorCode !== -3) {
      log.warn(`Blog preview: ${validatedURL} did not load: ${errorDescription}`)
    }
  })
  hostRef.value.appendChild(el)
  return view
}

const dropBack = () => {
  if (!back) return
  clearTimeout(back.timer)
  back.el.remove()
  back = null
  again = false
}

const show = async (pathname) => {
  let url
  try {
    url = await window.electron.ipcRenderer.invoke('mt::blog-preview-url', pathname)
  } catch (error) {
    log.error('Blog preview:', error)
    return
  }
  if (pathname !== props.htmlPath) return // the tab changed meanwhile
  shownPath = pathname
  pageUrl = url
  place = null
  loadedAt = Date.now()
  // Kept while another tab is in front, so the page is current on return.
  window.electron.ipcRenderer.send('mt::blog-preview-watch', pathname)
  dropBack()
  dropPatch()
  isStale = false
  if (!front) {
    front = createView(urlToShow(), false)
  } else {
    front.ready = false
    navigate(front, urlToShow())
  }
}

watch([() => props.htmlPath, () => props.revision], ([path, current], [, previous]) => {
  if (!path) return
  if (path !== shownPath) {
    show(path)
  } else if (current !== previous) {
    update()
  }
})
// Held or no longer held: the page with or without the unsaved text.
watch(
  () => props.held,
  () => {
    if (props.htmlPath && props.htmlPath === shownPath) update()
  }
)

const dropPatch = () => {
  if (patching) clearTimeout(patching.timer)
  patching = null
  patchAgain = false
}

const patchOver = (done) => {
  const follow = patchAgain
  dropPatch()
  if (!done) reload()
  else if (follow) update()
}

// The page says something new: only that is changed in the page on show, or,
// where that is not possible, the page is loaded again.
const update = () => {
  if (!front || !pageUrl) return
  if (!front.ready || back) {
    reload()
  } else if (patching) {
    patchAgain = true
  } else {
    loadedAt = Date.now()
    const id = ++patches
    patching = { id, timer: setTimeout(() => patchOver(false), PATCH_WAIT_MS) }
    front.el.send('patch', { id, url: urlToShow() })
  }
}

// Reads the page and everything it loads from disk again, behind the page on
// show (see the top). Called when the page cannot be patched, and by the host for View > Reload Images and Preview (changes made outside
// MarkText: the site's stylesheet, a script, data the page draws from).
const reload = () => {
  if (!front || !pageUrl) return
  dropPatch()
  loadedAt = Date.now()
  if (!front.ready) {
    isStale = true
  } else if (back) {
    again = true
  } else {
    back = createView(urlToShow(), true)
  }
}

// A change on disk that a reload since (after a save, say) has already shown is skipped.
const onPageChanged = (_event, { changedAt }) => {
  if (changedAt >= loadedAt) reload()
}

// Scroll the page to a place and mark it: `target` is `{ context }` (see preview/blogSync.js).
const reveal = (target) => {
  pendingReveal = target
  showPendingReveal()
}

defineExpose({ reveal, reload })

onMounted(() => {
  ipc.subscribe('mt::blog-preview-page-changed', onPageChanged)
  if (props.htmlPath) show(props.htmlPath)
})

onBeforeUnmount(() => {
  ipc.tearDown()
  dropBack()
  dropPatch()
  window.electron.ipcRenderer.send('mt::blog-preview-watch', null)
})
</script>

<style scoped>
.blog-preview {
  position: relative;
  width: 100%;
  height: 100%;
  background: #fff; /* the site's page background, also while loading */
}
.blog-preview-page {
  position: relative;
  width: 100%;
  height: 100%;
  isolation: isolate;
}
/* The webview on show above the one loading behind it (see the top). */
.blog-preview-page :deep(webview) {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex; /* a webview is inline by default and then leaves a gap */
}
.blog-preview-page :deep(webview.behind) {
  z-index: 0;
  pointer-events: none;
}
.blog-preview-hint {
  position: absolute;
  top: 8px;
  right: 72px; /* left of the pane's buttons */
  padding: 2px 8px;
  border-radius: 3px;
  font-size: 12px;
  color: var(--editorColor);
  background: var(--floatBgColor);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.15);
  pointer-events: none;
}
</style>
