<template>
  <div class="editor-with-tabs">
    <tabs v-show="showTabBar"></tabs>
    <div ref="containerRef" class="container">
      <div class="editor-side">
        <text-editor></text-editor>
        <editor-search></editor-search>
        <div id="over-the-editor"></div>
      </div>
      <!-- The preview of the document in front, when it is shown beside the
           editor. Mounted with the first document that has one and then
           kept, hidden when not wanted, so the page or PDF (and its scroll
           position) survives a visit to another tab. -->
      <template v-if="paneMounted">
        <div v-show="docked" class="preview-divider" @mousedown.prevent="startDrag"></div>
        <preview-pane
          v-show="docked"
          ref="paneRef"
          class="docked-preview"
          :style="{ width: `${previewPixels}px` }"
          :preview="preview"
          @sync="onSync"
        ></preview-pane>
      </template>
      <!-- The document compared with a committed version, in the preview's place. -->
      <diff-pane v-if="comparingShown" class="docked-diff" :style="{ width: `${comparePaneWidth(containerWidth)}px` }"></diff-pane>
      <!-- While dragging, the page would swallow the mouse events. -->
      <div v-if="dragging" class="preview-drag-cover"></div>
    </div>
    <tab-notifications></tab-notifications>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { storeToRefs } from 'pinia'
import Tabs from './tabs.vue'
import TextEditor from './textEditor.vue'
import EditorSearch from '../search'
import TabNotifications from './notifications.vue'
import PreviewPane from '../preview/PreviewPane.vue'
import { comparePaneWidth, comparing } from '../diff/diffState'
import { previewOf } from '../preview/previewOf'
import {
  previewDetached,
  previewFraction,
  previewVisible,
  previewWidth,
  setPreviewDetached,
  setPreviewFraction,
  setPreviewVisible
} from '../preview/paneState'
import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { createIpcRegistry } from '@/util/ipcSubscriptions'

defineProps({
  showTabBar: {
    type: Boolean,
    required: true
  }
})

const { currentFile } = storeToRefs(useEditorStore())

// Loaded when it is first asked for.
const DiffPane = defineAsyncComponent(() => import('../diff/DiffPane.vue'))
const comparingShown = computed(() => comparing.value && !!currentFile.value.id)

// --- The preview --------------------------------------------------------------
//
// The document in front may have a preview (see preview/previewOf.js). It is
// hidden, shown beside the editor, or shown in a window of its own
// (src/main/preview), and the choice is the user's and remembered
// (preview/paneState.js).

const preview = computed(() => previewOf(currentFile.value))
const docked = computed(() => !!preview.value && previewVisible.value && !previewDetached.value && !comparingShown.value)
const inWindow = computed(() => previewVisible.value && previewDetached.value)
const paneMounted = ref(false)
watch(docked, (show) => { if (show) paneMounted.value = true }, { immediate: true })
// While the preview is in its own window, nothing is kept here.
watch(previewDetached, (detached) => { if (detached) paneMounted.value = false })
const paneRef = ref(null)

// The preview's window is opened by the first document that has a preview,
// then follows the tab in front (showing nothing for a document without
// one), and is closed when the preview is hidden or docked again.
const send = (channel, ...args) => window.electron.ipcRenderer.send(channel, ...args)
watch(
  [inWindow, preview],
  ([own, shown], [wasOwn] = []) => {
    if (own) send('mt::preview-window-show', structuredClone(toRaw(shown)))
    // Also at the start: after a reload of this window, one may still be open.
    else if (wasOwn !== false) send('mt::preview-window-close')
  },
  { immediate: true, deep: true }
)

// A click in the preview that asks for its place in the source, from the
// docked pane or from the window.
const onSync = (payload) => {
  if (payload.kind === 'page') bus.emit('blog-preview:go-to-source', payload.click)
  else if (payload.kind === 'pdf') bus.emit('pdf-preview:go-to-source', payload)
}

// Scroll the preview, wherever it is, to a place in the document. Showing it
// first if it is hidden: the pane keeps the request until it has loaded.
const reveal = (target) => {
  if (!previewVisible.value) setPreviewVisible(true)
  if (!previewDetached.value) comparing.value = false
  // After the watcher above has asked for the window, if this opens it.
  if (previewDetached.value) nextTick(() => send('mt::preview-window-send', { type: 'reveal', target }))
  else if (paneRef.value) paneRef.value.reveal(target)
  else pendingReveal = target // the pane is being mounted
}
let pendingReveal = null
watch(paneRef, (pane) => {
  if (pane && pendingReveal) pane.reveal(pendingReveal)
  pendingReveal = null
})

// View > Reload Images and Preview.
const reload = () => {
  if (previewDetached.value) send('mt::preview-window-send', { type: 'reload' })
  else if (paneRef.value) paneRef.value.reload()
}

const onWindowEvent = (_event, { type, payload }) => {
  if (type === 'sync') onSync(payload)
  else if (type === 'dock') setPreviewDetached(false)
  else if (type === 'closed') setPreviewVisible(false)
}

const containerRef = ref(null)
const containerWidth = ref(0)
const previewPixels = computed(() => previewWidth(containerWidth.value, previewFraction.value))

const resizeObserver = new ResizeObserver(([entry]) => {
  containerWidth.value = entry.contentRect.width
})

const dragging = ref(false)
const startDrag = () => {
  dragging.value = true
  const { right } = containerRef.value.getBoundingClientRect()
  const onMove = (event) => {
    // Kept inside (0, 1): a drag past either edge of the window stops at the
    // narrowest editor or page instead of counting as no setting at all.
    const fraction = (right - event.clientX) / containerWidth.value
    setPreviewFraction(Math.min(Math.max(fraction, 0.01), 0.99))
  }
  const onUp = () => {
    dragging.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

const togglePreview = () => {
  // Behind the comparison, it is asked for, not put away.
  if (comparingShown.value && !previewDetached.value) {
    comparing.value = false
    setPreviewVisible(true)
  } else {
    setPreviewVisible(!previewVisible.value)
  }
}

const ipc = createIpcRegistry()

onMounted(() => {
  resizeObserver.observe(containerRef.value)
  ipc.subscribe('mt::preview-toggle', togglePreview)
  ipc.subscribe('mt::compare-toggle', () => { comparing.value = !comparing.value })
  ipc.subscribe('mt::preview-event', onWindowEvent)
  bus.on('preview:reveal', reveal)
  bus.on('invalidate-image-cache', reload)
})

onBeforeUnmount(() => {
  resizeObserver.disconnect()
  ipc.tearDown()
  bus.off('preview:reveal', reveal)
  bus.off('invalidate-image-cache', reload)
  send('mt::preview-window-close')
})
</script>

<style scoped>
.editor-with-tabs {
  position: relative;
  height: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;

  overflow: hidden;
  background: var(--editorBgColor);
  & > .container {
    position: relative;
    flex: 1;
    display: flex;
    overflow: hidden;
  }
}
.editor-side {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}
.docked-diff {
  flex: none;
  border-left: 1px solid var(--editorColor10);
}
.docked-preview {
  flex: none; /* its width is set by the split */
}
.preview-divider {
  flex: none;
  width: 5px;
  margin: 0 -2px;
  z-index: 1;
  cursor: col-resize;
  border-left: 2px solid transparent;
  border-right: 2px solid transparent;
  background: var(--editorColor10);
  background-clip: content-box;
}
.preview-divider:hover {
  background-color: var(--themeColor);
}
.preview-drag-cover {
  position: absolute;
  inset: 0;
  z-index: 2;
  cursor: col-resize;
}
</style>
