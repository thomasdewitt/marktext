// How the editor looks, and the classes language layers mark text with.
//
// Text that no layer has marked is prose, in the reading font. The layers
// (languages/latex, languages/markdown) use the same classes so that both
// kinds of file read as one editor:
//
//   mt-source (a line)   shown as code: monospace on a tinted band.
//                        Environments, display math, tables, raw HTML.
//   mt-syntax            markup that is not content (\emph, braces, **, $)
//   mt-h1 … mt-h4        heading text
//   mt-em mt-strong mt-mono mt-underline
//   mt-chip              a citation or cross-reference key
//   mt-comment
//   mt-math              a rendered inline formula (a widget)
//   mt-tex               the TeX of a formula shown as source: one being
//                        edited, one that cannot be rendered, display math
//                        inside a paragraph
//   mt-flash             the line or word a jump landed on, for a moment
//
// Colours come from the app theme's CSS variables. Fonts and sizes come from
// variables the component holding the editor sets from the preferences:
// --mtProseFont, --mtCodeFont, --mtFontSize, --mtLineHeight; the text column's
// width is the app's --editorAreaWidth.

import { EditorView } from '@codemirror/view'

const CODE_FONT = 'var(--mtCodeFont, "DejaVu Sans Mono", Menlo, Consolas, monospace)'

export const theme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--editorColor)',
    backgroundColor: 'var(--editorBgColor)',
    fontSize: 'var(--mtFontSize, 16px)'
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--mtProseFont, "Open Sans", "Helvetica Neue", sans-serif)',
    lineHeight: 'var(--mtLineHeight, 1.6)',
    overflow: 'auto'
  },
  '.cm-content': {
    maxWidth: 'var(--editorAreaWidth, 750px)',
    margin: '0 auto',
    // Room below the last line, so it is not typed at the window's bottom edge.
    padding: '40px 24px 40vh',
    caretColor: 'var(--editorColor)'
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--editorColor)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'var(--selectionColor)'
  },

  '.mt-source': {
    fontFamily: CODE_FONT,
    fontSize: '0.875em',
    backgroundColor: 'var(--codeBlockBgColor)',
    // The band is wider than the text column, so that the code itself starts
    // where the prose does.
    boxShadow: '-10px 0 0 var(--codeBlockBgColor), 10px 0 0 var(--codeBlockBgColor)'
  },
  '.mt-syntax': { color: 'var(--editorColor40)' },
  '.mt-comment': { color: 'var(--editorColor40)', fontStyle: 'italic' },
  '.mt-h1': { fontSize: '1.7em', fontWeight: '600', color: 'var(--editorColor80)' },
  '.mt-h2': { fontSize: '1.4em', fontWeight: '600', color: 'var(--editorColor80)' },
  '.mt-h3': { fontSize: '1.2em', fontWeight: '600', color: 'var(--editorColor80)' },
  '.mt-h4': { fontWeight: '600', color: 'var(--editorColor80)' },
  '.mt-em': { fontStyle: 'italic' },
  '.mt-strong': { fontWeight: '600', color: 'var(--editorColor80)' },
  '.mt-mono': { fontFamily: CODE_FONT, fontSize: '0.9em' },
  '.mt-chip': {
    fontFamily: CODE_FONT,
    fontSize: '0.8em',
    color: 'var(--themeColor)',
    backgroundColor: 'var(--themeColor10)',
    borderRadius: '3px',
    padding: '1px 3px'
  },
  '.mt-underline': { textDecoration: 'underline', textDecorationColor: 'var(--editorColor40)' },
  '.mt-math': { cursor: 'text' },
  '.mt-tex': { fontFamily: CODE_FONT, fontSize: '0.875em', color: 'var(--editorColor80)' },
  '.mt-flash': { animation: 'mt-flash 1.4s ease-out', borderRadius: '2px' },
  // Matches of the find bar's search, and the one selected.
  '.cm-searchMatch': { backgroundColor: 'rgba(255, 196, 0, 0.3)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(255, 150, 0, 0.6)' },
  '.cm-panels': { display: 'none' },
  '@keyframes mt-flash': {
    from: { backgroundColor: 'rgba(255, 196, 0, 0.3)' },
    to: { backgroundColor: 'rgba(255, 196, 0, 0)' }
  }
})
