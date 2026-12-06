<template>
  <div class="editor-with-tabs">
    <tabs v-show="showTabBar"></tabs>
    <div ref="containerRef" class="container">
      <div class="editor-side">
        <!-- Markdown is edited in Muya, with CodeMirror 5 over it in source
             code mode; every other kind of file in the new editor. -->
        <template v-if="isMarkdown">
          <editor
            :markdown="markdown"
            :cursor="cursor"
            :text-direction="textDirection"
            :platform="platform"
          ></editor>
          <source-code
            v-if="sourceCode"
            :markdown="markdown"
            :muyaIndexCursor="muyaIndexCursor"
            :text-direction="textDirection"
          ></source-code>
        </template>
        <!-- Mounted with the first such tab and then kept, so that its tabs
             keep their undo history while a Markdown tab is in front. -->
        <text-editor v-if="textEditorMounted" v-show="!isMarkdown"></text-editor>
        <!-- The find bar, for whichever editor is in front (Markdown's source
             code mode has none). -->
        <editor-search v-if="!isMarkdown || !sourceCode"></editor-search>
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
          @close="setPreviewVisible(false)"
          @detach="setPreviewDetached(true)"
        ></preview-pane>
      </template>
      <!-- While dragging, the page would swallow the mouse events. -->
      <div v-if="dragging" class="preview-drag-cover"></div>
    </div>
    <tab-notifications></tab-notifications>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { storeToRefs } from 'pinia'
import Tabs from './tabs.vue'
import Editor from './editor.vue'
import SourceCode from './sourceCode.vue'
import TextEditor from './textEditor.vue'
import EditorSearch from '../search'
import TabNotifications from './notifications.vue'
import PreviewPane from '../preview/PreviewPane.vue'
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
import { kindOfTab } from 'common/filesystem/documentKind'

defineProps({
  markdown: {
    type: String,
    required: true
  },
  cursor: {
    validator(value) {
      return typeof value === 'object'
    },
    required: true
  },
  muyaIndexCursor: {
    type: Object
  },
  sourceCode: {
    type: Boolean,
    required: true
  },
  showTabBar: {
    type: Boolean,
    required: true
  },
  textDirection: {
    type: String,
    required: true
  },
  platform: {
    type: String,
    required: true
  }
})

const { currentFile } = storeToRefs(useEditorStore())
const isMarkdown = computed(() => kindOfTab(currentFile.value) === 'markdown')
const textEditorMounted = ref(false)
watch(isMarkdown, (markdown) => { if (!markdown) textEditorMounted.value = true }, { immediate: true })

// --- The preview --------------------------------------------------------------
//
// The document in front may have a preview (see preview/previewOf.js). It is
// hidden, shown beside the editor, or shown in a window of its own
// (src/main/preview), and the choice is the user's and remembered
// (preview/paneState.js).

const preview = computed(() => previewOf(currentFile.value))
const docked = computed(() => !!preview.value && previewVisible.value && !previewDetached.value)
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

const ipc = createIpcRegistry()

onMounted(() => {
  resizeObserver.observe(containerRef.value)
  ipc.subscribe('mt::preview-toggle', () => setPreviewVisible(!previewVisible.value))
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
