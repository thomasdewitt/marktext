<template>
  <div
    ref="hostRef"
    class="text-editor"
    :class="{ plain: isPlain }"
    :style="look"
  ></div>
</template>

<script setup>
// The editor for every kind of file (see common/filesystem/documentKind):
// one CodeMirror view (src/renderer/src/editor) whose document is the
// current tab's text, read through the language layer of its kind.
//
// Each tab keeps its own document, undo history and scroll position while
// another tab is in front. Every edit goes to the store at once, so what a
// save writes is what the editor shows; the word count and the headings,
// which read the whole text, follow a moment later.

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { lineNumbers } from '@codemirror/view'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'
import { createEditor, tabWidth } from '@/editor'
import { frontEditor } from '@/editor/frontEditor'
import { goToPlace, takeJump } from '@/editor/jump'
import { languageLayer } from '@/editor/languages'
import { autoPair } from '@/editor/autoPair'
import { clearPrintout, copyAsHtml, exportDocument } from '@/editor/exportDocument'
import { imageInput, insertImage } from '@/editor/languages/markdown/imageInput'
import { appImageHost } from '@/editor/imageHost'
import { linkHost } from '@/editor/languages/links'
import { copyAsMarkdown, pasteAsPlainText, selectedText } from '@/editor/selectionClipboard'
import notice from '@/services/notification'
import { useEditorStore } from '@/store/editor'
import { useNavigatorStore } from '@/store/navigator'
import { usePreferencesStore } from '@/store/preferences'
import { createIpcRegistry } from '@/util/ipcSubscriptions'
import { useEditorLook } from './editorLook'
import { pdfPlaceOfSource, sourceOfPdfClick } from '../preview/latexSync'
import { pagePlaceOfSource, sourceOfPageClick } from '../preview/blogSync'
import { pairedPage } from '../preview/previewOf'
import { toOffset, toPosition } from '@/editor/positions'
import { kindOfTab } from 'common/filesystem/documentKind'
import { wordCount } from '@/util/wordCount'

const SUMMARY_DELAY_MS = 300

const { t } = useI18n()
const editorStore = useEditorStore()
const navigatorStore = useNavigatorStore()
const ipc = createIpcRegistry()
const { currentFile } = storeToRefs(editorStore)
const {
  tabSize,
  sourceCode,
  superSubScript,
  footnote,
  autoPairBracket,
  autoPairMarkdownSyntax
} = storeToRefs(
  usePreferencesStore()
)

const hostRef = ref(null)
const look = useEditorLook()
let editor = null
// The tab whose document the editor shows, and its kind.
let shownId = null
let shownKind = null
// By tab id: the documents of the tabs not in front.
const snapshots = new Map()
let summaryTimer = null

// Shown as plain source: a kind with no language layer, or source code mode.
const layer = computed(() => (sourceCode.value ? null : languageLayer(kindOfTab(currentFile.value))))
const isPlain = computed(() => !layer.value)
// What a layer is told about the document and the preferences (see languages/index.js).
const layerOptions = computed(() => ({
  pathname: (currentFile.value && currentFile.value.pathname) || null,
  superSubScript: superSubScript.value,
  footnote: footnote.value
}))
// Pairs while typing follow the kind of file in both modes; only the mixed
// mode knows where code and math are.
const pairing = () => {
  const reader = languageLayer(kindOfTab(currentFile.value))
  const markers = autoPairMarkdownSyntax.value && reader && reader.pairs ? reader.pairs.markers : ''
  return autoPair({ brackets: autoPairBracket.value, markers, isLiteral: reader && reader.pairs ? reader.pairs.isLiteral : undefined })
}
// A link followed with Cmd/Ctrl+click (languages/links.js): a web address or
// a file goes to the main process, which opens it in the browser, in a tab or
// with the system; a heading of this document is gone to as from the sidebar.
const followLinks = linkHost.of({
  open: (href) => {
    const { pathname } = currentFile.value
    window.electron.ipcRenderer.send('mt::format-link-click', {
      data: { href },
      dirname: pathname ? window.path.dirname(pathname) : null
    })
  },
  goToLine: (line) => editor.goTo({ line, column: Infinity }, { top: HEADING_TOP_GAP })
})
// The layer as the editor takes it, with pairs and tab width; for plain
// source just those, and line numbers in source code mode. A Markdown tab also takes dropped and pasted images
// (with what the app knows about files and the clipboard).
const layerExtension = () => {
  const typing = [pairing(), tabWidth(tabSize.value)]
  if (sourceCode.value) typing.push(lineNumbers())
  if (!layer.value) return typing
  const extension = layer.value.extension(layerOptions.value)
  const images = kindOfTab(currentFile.value) === 'markdown' ? [imageInput(appImageHost)] : []
  return [extension, typing, followLinks, ...images]
}

// For the parts of the window that work beside the editor.
const announce = () => {
  const language = [tabWidth(tabSize.value)]
  if (sourceCode.value) language.push(lineNumbers())
  if (layer.value) language.push(layer.value.extension(layerOptions.value))
  frontEditor.value = { editor, tabId: shownId, language }
}

// The headings of the text, in the shape the sidebar lists them (in source
// code mode too: the sidebar is the same document's).
const headings = (text) => {
  // Of the tab the editor shows, which for a moment during a switch is not
  // yet the tab in front.
  const reader = languageLayer(shownKind)
  return reader ? reader.outline(text).map(({ level, title, line }) => ({ lvl: level, content: title, line })) : []
}
// The lines of the shown tab's headings, as last listed: for jumps from the
// sidebar and for marking there the heading in view.
let headingLines = []
// A heading jumped to is drawn this far below the top of the view.
const HEADING_TOP_GAP = 30
// Where the caret was last put (by a click, a key, a jump): its line, and the
// scroll position that left the text at. Null once the text has been scrolled
// away from there.
let caretPlace = null
// True from a move of the caret until the scroll it causes is over.
let caretMoving = false

const commit = () => {
  editorStore.LISTEN_FOR_CONTENT_CHANGE({ id: shownId, markdown: editor.text() })
  clearTimeout(summaryTimer)
  summaryTimer = setTimeout(summarize, SUMMARY_DELAY_MS)
}

// What was read from a text, kept with it: going back to a tab whose text has
// not changed reads nothing again (a tenth of a second for a megabyte).
const readings = new WeakMap()
const readingOf = (doc, text) => {
  let reading = readings.get(doc)
  if (!reading || reading.kind !== shownKind) {
    reading = { kind: shownKind, toc: headings(text), words: wordCount(text) }
    readings.set(doc, reading)
  }
  return reading
}

const summarize = () => {
  clearTimeout(summaryTimer)
  summaryTimer = null
  if (!shownId) return
  const text = editor.text()
  const { toc, words } = readingOf(editor.state().doc, text)
  headingLines = toc.map((heading) => heading.line)
  editorStore.LISTEN_FOR_CONTENT_CHANGE({ id: shownId, markdown: text, wordCount: words, toc })
  reportHeadingInView()
  // The find bar's count follows the text while the bar is open.
  if (searching && isInFront()) editorStore.SEARCH(editor.findState())
}

// The sidebar marks the heading the reader is at. That is the section the
// caret was last put in, also when its heading is too close to the end of the
// document to reach the top of the view; once the text is scrolled away from
// there, it is the section at the top of what is on screen.
const reportHeadingInView = () => {
  if (!editor || caretMoving) return
  if (caretPlace && Math.abs(editor.scrollTop() - caretPlace.scrollTop) >= 2) caretPlace = null
  const line = caretPlace ? caretPlace.line : editor.lineAtTop(HEADING_TOP_GAP + 10)
  navigatorStore.activeHeadingIndex = headingLines.findLastIndex((headingLine) => headingLine <= line)
}
const noteCaret = ({ line }) => {
  caretMoving = true
  // Once the editor has scrolled the caret into view.
  requestAnimationFrame(() => {
    caretMoving = false
    if (!editor) return
    caretPlace = { line, scrollTop: editor.scrollTop() }
    reportHeadingInView()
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
    shownKind = kindOfTab(tab)
    caretPlace = null
    const kept = snapshots.get(tab.id)
    snapshots.delete(tab.id)
    if (kept) {
      editor.restore(kept)
      editor.setLanguage(layerExtension())
    } else {
      editor.open(text, layerExtension())
    }
    // The find bar stays as it is from tab to tab: this one shows the matches of
    // its search, or none if it was closed since this tab was last in front.
    if (searching) editor.markMatches(searching.value, searching.opt)
    else if (editor.findState().value) editor.markMatches('')
    summarize()
    // Putting another document in the view moves no caret, so nothing else says
    // that the menus and the selection count are now this tab's.
    reportedMenus = null
    reportMenus(editor.state())
    reportSelectionCount()
    announce()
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

// The heading comes to the top of the view, with the caret at its end, so
// typing continues there.
const goToHeading = (index) => {
  if (index < 0 || index >= headingLines.length) return
  editor.goTo({ line: headingLines[index], column: Infinity }, { top: HEADING_TOP_GAP })
}

// Jumps asked for while their file was not showing: a place (see editor/jump.js) or a sidebar heading.
const takeWaitingJumps = () => {
  if (!editor || !currentFile.value || currentFile.value.id !== shownId) return
  const jump = takeJump(currentFile.value.pathname)
  if (jump) editor.goTo(jump.position, { flash: jump.flash, end: jump.end })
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

// --- A blog post: its page and the note in step (preview/blogSync.js) ---------

// A click on the page: the caret goes to the character clicked.
const onPageClick = (click) => {
  if (!isInFront() || !pairedPage(currentFile.value)) return
  const hit = sourceOfPageClick(editor.text(), click)
  if (!hit) brief(t('blogPreview.noMatchInEditor'))
  else editor.goTo(toPosition(editor.view.state.doc, hit.index), { flash: 'word' })
}

// The other way, for the View menu's item and a modified click: the page of
// a paired note, else the PDF.
const revealInPreview = (caret) => {
  if (!pairedPage(currentFile.value)) return revealInPdf(caret)
  if (!isInFront()) return
  const place = pagePlaceOfSource(editor.text(), toOffset(editor.view.state.doc, caret))
  if (place) bus.emit('preview:reveal', place)
}

// --- The find bar (components/search) ----------------------------------------------

// What the bar searches for: { value, opt }, or null when there is nothing.
let searching = null
const onSearch = ({ value, opt }) => {
  searching = value ? { value, opt } : null
  if (!isInFront()) return
  editorStore.SEARCH(editor.find(value, opt))
  // The bar was closed: typing goes on in the text, at the match last selected.
  if (!value && opt && opt.selectHighlight) editor.focus()
}
// The find bar and Find in Folder ask what is selected, to open searching for it.
const onSelectedText = (reply) => isInFront() && reply(editor.selectedText())
const onReplace = ({ value, opt }) => isInFront() && editorStore.SEARCH(editor.replace(value, opt))
const onFindAction = (action) => isInFront() && editorStore.SEARCH(editor.findStep(action))

// The store announces a tab coming to the front and a tab reloaded from disk.
const onFileChanged = ({ id, markdown }) => {
  const tab = currentFile.value
  if (!editor || !tab || tab.id !== id) return
  if (typeof markdown === 'string') show(tab, markdown)
}

// The menus' items arrive on the bus.
const isInFront = () => !!editor && !!currentFile.value && currentFile.value.id === shownId
const menuActions = {
  undo: () => isInFront() && editor.undo(),
  redo: () => isInFront() && editor.redo(),
  selectAll: () => isInFront() && editor.selectAll(),
  duplicate: () => isInFront() && editor.duplicateLines(),
  deleteParagraph: () => isInFront() && editor.deleteLines()
}

// A Format or Paragraph menu item, by the name the menu sends. Nothing
// happens for a kind of document the menu does not apply to.
const runMenuCommand = (menu) => (name) => {
  const command = isInFront() && layer.value && layer.value[menu] && layer.value[menu][name]
  if (command) editor.run(command)
  if (isInFront()) {
    reportedMenus = null
    reportMenus(editor.state())
  }
}

// The Format and Paragraph menus tick what is in force at the selection. The
// main process is told when that changes, and after each of their items has
// run (a click ticks or unticks the item by itself, whatever it did).
let reportedMenus = null
const reportMenus = (state) => {
  const reader = layer.value
  const formats = reader && reader.activeFormats ? reader.activeFormats(state) : []
  const paragraphs = reader && reader.activeParagraphs ? reader.activeParagraphs(state) : []
  const key = `${formats.join(' ')}|${paragraphs.join('|')}`
  if (key === reportedMenus) return
  reportedMenus = key
  editorStore.SELECTION_MENUS({ formats, paragraphs })
}

// The title bar counts the selected text beside the whole text.
let countedSelection = false
const reportSelectionCount = () => {
  const selected = editor ? editor.selectedText() : ''
  if (!selected && !countedSelection) return
  countedSelection = !!selected
  editorStore.UPDATE_SELECTION_WORD_COUNT(selected ? wordCount(selected) : null)
}

const onCaret = (position, state) => {
  noteCaret(position)
  reportMenus(state)
  reportSelectionCount()
}

// The layer changes with the kind of document and source code mode, and is
// told again when the document gets another path (Save As) or a preference
// it reads changes.
watch([layer, sourceCode, layerOptions, autoPairBracket, autoPairMarkdownSyntax, tabSize], () => {
  if (!editor) return
  editor.setLanguage(layerExtension())
  if (currentFile.value.id === shownId) announce() // else `show` does, for the tab now coming to the front
})

// A closed tab's document is not kept.
watch(
  () => editorStore.tabs.map((tab) => tab.id),
  (ids) => {
    for (const id of snapshots.keys()) if (!ids.includes(id)) snapshots.delete(id)
  }
)

// --- Export, images and the clipboard (the Markdown layer's) ----------------------

const preferences = usePreferencesStore()
// A Markdown tab in front, read through its layer (not in source code mode).
const isMarkdownInFront = () => isInFront() && kindOfTab(currentFile.value) === 'markdown'
const isMarkdownShown = () => isMarkdownInFront() && !!layer.value

const onExport = (options) => {
  if (!isMarkdownInFront()) brief('Export and print work on Markdown files.')
  else exportDocument({ markdown: editor.text(), options, preferences })
}

const clipboardActions = {
  export: onExport,
  'print-service-clearup': clearPrintout,
  // A path to an image file. (Nothing sends this at present: Format > Image runs the layer's image command.)
  'insert-image': (src) => isMarkdownShown() && insertImage(editor.view, src),
  copyAsMarkdown: () => isInFront() && copyAsMarkdown(editor.view),
  copyAsHtml: () => isMarkdownInFront() && copyAsHtml(selectedText(editor.view.state), preferences),
  pasteAsPlainText: () => isInFront() && pasteAsPlainText(editor.view),
  // macOS: the screenshot is on the clipboard as pixels; pasting it does what
  // pasting any image does (languages/markdown/imageInput.js).
  'screenshot-captured': () => {
    if (!isMarkdownShown()) return
    editor.focus()
    document.execCommand('paste')
  }
}

const busHandlers = {
  'editor-focus': () => isInFront() && editor.focus(),
  'file-changed': onFileChanged,
  'text-editor:take-jump': takeWaitingJumps,
  'navigator:go-to-heading': onGoToHeading,
  'pdf-preview:go-to-source': onPdfClick,
  'blog-preview:go-to-source': onPageClick,
  'editor:selected-text': onSelectedText,
  searchValue: onSearch,
  replaceValue: onReplace,
  'find-action': onFindAction,
  format: runMenuCommand('format'),
  paragraph: runMenuCommand('paragraph'),
  ...menuActions,
  ...clipboardActions
}

onMounted(() => {
  editor = createEditor({
    parent: hostRef.value,
    onChange: commit,
    onCaret,
    onScroll: reportHeadingInView,
    onModClick: revealInPreview
  })
  for (const [name, handler] of Object.entries(busHandlers)) bus.on(name, handler)
  ipc.subscribe('mt::preview-reveal-caret', () => revealInPreview(editor.caret()))
  show(currentFile.value, currentFile.value.markdown)
})

onBeforeUnmount(() => {
  for (const [name, handler] of Object.entries(busHandlers)) bus.off(name, handler)
  ipc.tearDown()
  if (summaryTimer) summarize()
  frontEditor.value = null
  editor.destroy()
  editor = null
})
</script>

<style>
/* Not scoped: an old version shown beside the editor (components/diff) is one of these too. */
.text-editor {
  height: 100%;
}
/* A thin scrollbar with no track: the page's edge stays the editor's colour. */
.text-editor .cm-scroller::-webkit-scrollbar {
  background: transparent;
}
.text-editor .cm-scroller::-webkit-scrollbar:vertical {
  width: 8px;
}
/* Plain source: everything in the code font, as source code mode shows Markdown. */
.text-editor.plain .cm-scroller {
  font-family: var(--mtCodeFont, 'DejaVu Sans Mono', Menlo, Consolas, monospace);
  font-size: var(--mtCodeFontSize, 0.9em);
}
</style>
