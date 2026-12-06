<template>
  <div
    ref="hostRef"
    class="text-editor"
    :class="{ plain: isPlain }"
    :style="{
      '--mtProseFont': editorFontFamily ? `'${editorFontFamily}', sans-serif` : undefined,
      '--mtCodeFont': codeFontFamily ? `'${codeFontFamily}', monospace` : undefined,
      '--mtFontSize': `${fontSize}px`,
      '--mtLineHeight': lineHeight
    }"
  ></div>
</template>

<script setup>
// The editor for every kind of file that is not Markdown (see
// common/filesystem/documentKind): one CodeMirror view (src/renderer/src/editor)
// whose document is the current tab's text.
//
// Each tab keeps its own document, undo history and scroll position while
// another tab is in front. Every edit goes to the store at once, so what a
// save writes is what the editor shows; the word count and the headings,
// which read the whole text, follow a moment later.

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import bus from '@/bus'
import { createEditor } from '@/editor'
import { languageLayer } from '@/editor/languages'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { kindOfTab } from 'common/filesystem/documentKind'
import { wordCount } from 'muya/lib/utils'

const SUMMARY_DELAY_MS = 300

const editorStore = useEditorStore()
const { currentFile } = storeToRefs(editorStore)
const { editorFontFamily, codeFontFamily, fontSize, lineHeight, sourceCode } = storeToRefs(
  usePreferencesStore()
)

const hostRef = ref(null)
let editor = null
// The tab whose document the editor shows.
let shownId = null
// By tab id: the documents of the tabs not in front.
const snapshots = new Map()
let summaryTimer = null

// Shown as plain source: a kind with no language layer, or source code mode.
const layer = computed(() => (sourceCode.value ? null : languageLayer(kindOfTab(currentFile.value))))
const isPlain = computed(() => !layer.value)

// The headings of the text, in the shape the sidebar lists them.
const headings = (text) =>
  layer.value ? layer.value.outline(text).map(({ level, title, line }) => ({ lvl: level, content: title, line })) : []

const commit = () => {
  editorStore.LISTEN_FOR_CONTENT_CHANGE({ id: shownId, markdown: editor.text() })
  clearTimeout(summaryTimer)
  summaryTimer = setTimeout(summarize, SUMMARY_DELAY_MS)
}

const summarize = () => {
  clearTimeout(summaryTimer)
  summaryTimer = null
  if (!shownId) return
  const text = editor.text()
  editorStore.LISTEN_FOR_CONTENT_CHANGE({
    id: shownId,
    markdown: text,
    wordCount: wordCount(text),
    toc: headings(text)
  })
}

// Show `tab` in the editor, with `text` as its content.
const show = (tab, text) => {
  if (tab.id !== shownId) {
    if (shownId) {
      if (summaryTimer) summarize()
      snapshots.set(shownId, editor.snapshot())
    }
    shownId = tab.id
    const kept = snapshots.get(tab.id)
    snapshots.delete(tab.id)
    if (kept) {
      editor.restore(kept)
      editor.setLanguage(layer.value && layer.value.extension())
    } else {
      editor.open(text, layer.value && layer.value.extension())
    }
    summarize()
  }
  // The file changed on disk, here or while another tab was in front.
  if (editor.text() !== text) {
    editor.setText(text)
    summarize()
  }
  editor.focus()
}

// The store announces a tab coming to the front and a tab reloaded from disk.
const onFileChanged = ({ id, markdown }) => {
  const tab = currentFile.value
  if (!editor || !tab || tab.id !== id || kindOfTab(tab) === 'markdown') return
  if (typeof markdown === 'string') show(tab, markdown)
}

// A jump asked for from outside: the PDF, the sidebar, an error in the build log.
const onGoTo = ({ tabId, position, flash }) => {
  if (editor && tabId === shownId) editor.goTo(position, { flash })
}

// The Edit menu's items arrive on the bus. They are for this editor while
// one of its tabs is in front (Muya is not mounted then).
const isInFront = () => !!editor && !!currentFile.value && currentFile.value.id === shownId
const menuActions = {
  undo: () => isInFront() && editor.undo(),
  redo: () => isInFront() && editor.redo(),
  selectAll: () => isInFront() && editor.selectAll()
}

watch(layer, (value) => {
  if (editor) editor.setLanguage(value && value.extension())
})

// A closed tab's document is not kept.
watch(
  () => editorStore.tabs.map((tab) => tab.id),
  (ids) => {
    for (const id of snapshots.keys()) if (!ids.includes(id)) snapshots.delete(id)
  }
)

onMounted(() => {
  editor = createEditor({ parent: hostRef.value, onChange: commit })
  bus.on('file-changed', onFileChanged)
  bus.on('text-editor:go-to', onGoTo)
  for (const [name, action] of Object.entries(menuActions)) bus.on(name, action)
  show(currentFile.value, currentFile.value.markdown)
})

onBeforeUnmount(() => {
  bus.off('file-changed', onFileChanged)
  bus.off('text-editor:go-to', onGoTo)
  for (const [name, action] of Object.entries(menuActions)) bus.off(name, action)
  if (summaryTimer) summarize()
  editor.destroy()
  editor = null
})
</script>

<style scoped>
.text-editor {
  height: 100%;
}
/* Plain source: everything in the code font, as source code mode shows Markdown. */
.text-editor.plain :deep(.cm-scroller) {
  font-family: var(--mtCodeFont, 'DejaVu Sans Mono', monospace);
  font-size: 0.9em;
}
</style>
