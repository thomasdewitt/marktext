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
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { createEditor } from '@/editor'
import { goToPlace, takeJump } from '@/editor/jump'
import { languageLayer } from '@/editor/languages'
import notice from '@/services/notification'
import { useEditorStore } from '@/store/editor'
import { useNavigatorStore } from '@/store/navigator'
import { usePreferencesStore } from '@/store/preferences'
import { createIpcRegistry } from '@/util/ipcSubscriptions'
import { pdfPlaceOfSource, sourceOfPdfClick } from '../preview/latexSync'
import { kindOfTab } from 'common/filesystem/documentKind'
import { wordCount } from 'muya/lib/utils'

const SUMMARY_DELAY_MS = 300

const { t } = useI18n()
const editorStore = useEditorStore()
const navigatorStore = useNavigatorStore()
const ipc = createIpcRegistry()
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
// The lines of the shown tab's headings, as last listed: for jumps from the
// sidebar and for marking there the heading the caret is under.
let headingLines = []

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
  const toc = headings(text)
  headingLines = toc.map((heading) => heading.line)
  editorStore.LISTEN_FOR_CONTENT_CHANGE({ id: shownId, markdown: text, wordCount: wordCount(text), toc })
  reportHeadingAtCaret(editor.caret())
}

const reportHeadingAtCaret = ({ line }) => {
  navigatorStore.activeHeadingIndex = headingLines.findLastIndex((headingLine) => headingLine <= line)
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
  // After the scroll position restored for the tab has been applied.
  requestAnimationFrame(takeWaitingJumps)
}

// --- Jumps from outside ---------------------------------------------------------

const brief = (message) => notice.notify({ title: '', message, type: 'warning', time: 2500 })

// Whether a jump's target ({ tabId } or { pathname }) is the tab shown.
const isShown = (target) => {
  const tab = currentFile.value
  if (!tab || tab.id !== shownId) return false
  return target.tabId ? target.tabId === tab.id : window.fileUtils.isSamePathSync(target.pathname, tab.pathname)
}

const goToHeading = (index) => {
  if (index >= 0 && index < headingLines.length) editor.goTo({ line: headingLines[index], column: 0 })
}

// Jumps asked for while their file was not showing: a place (see editor/jump.js) or a sidebar heading.
const takeWaitingJumps = () => {
  if (!editor || !currentFile.value || currentFile.value.id !== shownId) return
  const jump = takeJump(currentFile.value.pathname)
  if (jump) editor.goTo(jump.position, { flash: jump.flash })
  const heading = navigatorStore.pendingHeadingJump
  if (heading && isShown(heading)) {
    navigatorStore.pendingHeadingJump = null
    goToHeading(heading.index)
  }
}

// A heading clicked in the sidebar. For a file that is not showing yet, the
// jump waits in the navigator store.
const onGoToHeading = (target) => {
  if (!editor || !isShown(target)) return
  navigatorStore.pendingHeadingJump = null
  goToHeading(target.index)
}

// --- LaTeX: the PDF and the source in step ---------------------------------------

const builtPdf = () => {
  const tab = currentFile.value
  return (tab && kindOfTab(tab) === 'latex' && tab.latex && tab.latex.pdf) || null
}

// The text of a source file as it is now: a tab's, or the file's on disk
// (with the editor's line endings, so that the two compare line by line).
const textOf = async (pathname) => {
  const tab = editorStore.tabs.find((candidate) => candidate.pathname && window.fileUtils.isSamePathSync(candidate.pathname, pathname))
  if (tab) return tab.id === shownId ? editor.text() : tab.markdown
  return (await window.fileUtils.readFile(pathname)).toString('utf8').replace(/\r\n?/g, '\n')
}

// A click in the PDF: the caret goes to the character clicked.
const onPdfClick = async ({ position, context }) => {
  const pdfPath = builtPdf()
  if (!pdfPath) return
  const place = await sourceOfPdfClick({ pdfPath, position, context, textOf })
  if (!place) brief(t('preview.nothingThere'))
  else goToPlace({ pathname: place.pathname, position: place.position, flash: place.exact ? 'word' : 'line' })
}

// The other way: show in the PDF where a place in the source is printed (the
// caret, for the View menu's item; the place clicked, for a modified click).
const revealInPdf = async (caret) => {
  const pdfPath = builtPdf()
  if (!pdfPath || !isInFront()) return
  const place = await pdfPlaceOfSource({ pdfPath, pathname: currentFile.value.pathname, text: editor.text(), caret })
  if (!place) brief(t('preview.notInPdf'))
  else bus.emit('preview:reveal', place)
}

// --- The find bar (components/search) ----------------------------------------------

const onSearch = ({ value, opt }) => {
  if (!isInFront()) return
  editorStore.SEARCH(editor.find(value, opt))
  // The bar was closed: typing goes on in the text, at the match last selected.
  if (!value && opt && opt.selectHighlight) editor.focus()
}
const onReplace = ({ value, opt }) => isInFront() && editorStore.SEARCH(editor.replace(value, opt))
const onFindAction = (action) => isInFront() && editorStore.SEARCH(editor.findStep(action))

// The store announces a tab coming to the front and a tab reloaded from disk.
const onFileChanged = ({ id, markdown }) => {
  const tab = currentFile.value
  if (!editor || !tab || tab.id !== id || kindOfTab(tab) === 'markdown') return
  if (typeof markdown === 'string') show(tab, markdown)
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

const busHandlers = {
  'file-changed': onFileChanged,
  'text-editor:take-jump': takeWaitingJumps,
  'navigator:go-to-heading': onGoToHeading,
  'pdf-preview:go-to-source': onPdfClick,
  searchValue: onSearch,
  replaceValue: onReplace,
  'find-action': onFindAction,
  ...menuActions
}

onMounted(() => {
  editor = createEditor({
    parent: hostRef.value,
    onChange: commit,
    onCaret: reportHeadingAtCaret,
    onModClick: revealInPdf
  })
  for (const [name, handler] of Object.entries(busHandlers)) bus.on(name, handler)
  ipc.subscribe('mt::preview-reveal-caret', () => revealInPdf(editor.caret()))
  show(currentFile.value, currentFile.value.markdown)
})

onBeforeUnmount(() => {
  for (const [name, handler] of Object.entries(busHandlers)) bus.off(name, handler)
  ipc.tearDown()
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
