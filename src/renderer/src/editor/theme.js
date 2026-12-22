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
//   mt-em mt-strong mt-mono mt-underline mt-strike mt-highlight mt-sub mt-sup
//   mt-link              a link's text
//   mt-quote (a line)    a line of a block quote: a rule down its left side
//   mt-gap (a line)      the blank line after a paragraph, drawn as a small gap
//   mt-hr (a line)       a horizontal rule: a line drawn behind its dimmed `---`
//   mt-task              a task list item's checkbox (a widget: an input in a span)
//   mt-image             an image shown below its source line (a widget: an img in a div)
//   mt-chip              a citation or cross-reference key
//   mt-unmatched         on a footnote's chip: its reference and definition do not
//                        match (a wavy underline; the tooltip says how)
//   mt-comment
//   mt-math              a rendered inline formula (a widget)
//   mt-tex               the TeX of a formula shown as source: one being
//                        edited, one that cannot be rendered, display math
//                        inside a paragraph
//   mt-flash             the line or word a jump landed on, for a moment
//   mt-code-keyword mt-code-string mt-code-comment mt-code-number mt-code-name
//                        code in a named language (languages/code.js)
//   mt-diff-new mt-diff-old (lines) mt-diff-new-word mt-diff-old-word
//                        what differs from another version (compare.js)
//   mt-diff-gap          the room of lines only the other version has (a widget);
//                        mt-diff-level, room that marks no difference
//   mt-bracket           a bracket beside the caret and its partner, in code
//                        and math (languages/brackets.js)
//   mt-bracket-unmatched one with no partner, or the wrong one
//
// Colours come from the app theme's CSS variables; a theme sets the colours of
// code with --mtCodeKeyword, --mtCodeString, --mtCodeNumber, --mtCodeName and
// --mtCodeComment, or takes the defaults here, which are for a light page. Fonts and sizes come from
// variables the component holding the editor sets from the preferences:
// --mtProseFont, --mtCodeFont, --mtFontSize, --mtCodeFontSize, --mtLineHeight,
// and --mtColumnWidth for the text column when the theme's --editorAreaWidth is
// not wanted.

import { EditorView } from '@codemirror/view'

const CODE_FONT = 'var(--mtCodeFont, "DejaVu Sans Mono", Menlo, Consolas, monospace)'
const CODE_SIZE = 'var(--mtCodeFontSize, 0.875em)'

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
    maxWidth: 'var(--mtColumnWidth, var(--editorAreaWidth, 750px))',
    margin: '0 auto',
    // Room below the last line, so it is not typed at the window's bottom edge.
    padding: '40px 0 40vh',
    caretColor: 'var(--editorColor)'
  },
  // The space beside the text is each line's own, so that a selection running
  // over a wrapped line is drawn from the text's edge and not from the page's.
  '.cm-line': { padding: '0 24px' },
  // Line numbers (source code mode) stand right beside the text column, and the
  // two are centred together.
  '.cm-gutters.cm-gutters-before': {
    marginLeft: 'auto',
    border: 'none',
    backgroundColor: 'var(--editorBgColor)',
    color: 'var(--editorColor40)'
  },
  '.cm-gutters ~ .cm-content': { marginLeft: '0' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 0 0 12px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--editorColor)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'var(--selectionColor)'
  },

  // With the leading of the lines around it, about 1em between paragraphs.
  '.mt-gap': {
    lineHeight: 0.4
  },

  // Drawn over a source line's own band.
  '.cm-line.mt-diff-new': { backgroundImage: 'linear-gradient(var(--diffNewLine), var(--diffNewLine))' },
  '.cm-line.mt-diff-old': { backgroundImage: 'linear-gradient(var(--diffOldLine), var(--diffOldLine))' },
  '.mt-diff-new-word': { backgroundColor: 'var(--diffNewWord)', borderRadius: '2px' },
  '.mt-diff-old-word': { backgroundColor: 'var(--diffOldWord)', borderRadius: '2px' },
  '.mt-diff-gap': {
    background: 'repeating-linear-gradient(-45deg, transparent 0 5px, var(--editorColor10) 5px 6px)'
  },

  '.mt-source': {
    fontFamily: CODE_FONT,
    fontSize: CODE_SIZE,
    position: 'relative'
  },
  // The band is 10px wider than the text column on each side, so that the
  // code itself starts where the prose does (the space beside the text is the
  // line's own padding, see `.cm-line`). It is drawn under the selection,
  // which CodeMirror draws in a layer behind the text: a background of the
  // line itself would cover it.
  '.mt-source::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '14px',
    right: '14px',
    background: 'var(--codeBlockBgColor)',
    zIndex: -1000,
    pointerEvents: 'none'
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
  '.mt-link': { color: 'var(--themeColor)' },
  '.mt-chip': {
    fontFamily: CODE_FONT,
    fontSize: '0.8em',
    color: 'var(--themeColor)',
    backgroundColor: 'var(--themeColor10)',
    borderRadius: '3px',
    padding: '1px 3px'
  },
  '.mt-unmatched': {
    textDecoration: 'underline wavy',
    textDecorationColor: 'var(--deleteColor, #ff6969)',
    textUnderlineOffset: '2px'
  },
  '.mt-underline': { textDecoration: 'underline', textDecorationColor: 'var(--editorColor40)' },
  '.mt-strike': { textDecoration: 'line-through', color: 'var(--editorColor50)' },
  '.mt-highlight': { backgroundColor: 'var(--highlightColor, rgba(255, 196, 0, 0.35))', borderRadius: '2px' },
  '.mt-sub': { fontSize: '0.75em', verticalAlign: 'sub' },
  '.mt-sup': { fontSize: '0.75em', verticalAlign: 'super' },
  '.cm-line.mt-quote': {
    // A rule 3px wide at the text's left edge, and the text 14px in from it.
    backgroundImage: 'linear-gradient(var(--editorColor10), var(--editorColor10))',
    backgroundSize: '3px 100%',
    backgroundPosition: '24px 0',
    backgroundRepeat: 'no-repeat',
    paddingLeft: '41px',
    color: 'var(--editorColor80)'
  },
  '.mt-hr': {
    backgroundImage: 'linear-gradient(var(--editorColor10), var(--editorColor10))',
    backgroundSize: 'calc(100% - 48px) 1px',
    backgroundPosition: '24px 50%',
    backgroundRepeat: 'no-repeat'
  },
  '.mt-task': { display: 'inline-flex', verticalAlign: 'middle', marginRight: '4px' },
  '.mt-task input': { margin: '0', cursor: 'pointer', accentColor: 'var(--themeColor)' },
  '.mt-image': { padding: '6px 24px' },
  '.mt-image img': { display: 'block', maxWidth: '100%', borderRadius: '2px' },
  '.mt-math': { cursor: 'text' },
  '.mt-tex': { fontFamily: CODE_FONT, fontSize: CODE_SIZE, color: 'var(--editorColor80)' },
  '.mt-code-keyword': { color: 'var(--mtCodeKeyword, #a626a4)' },
  '.mt-code-string': { color: 'var(--mtCodeString, #50a14f)' },
  '.mt-code-number': { color: 'var(--mtCodeNumber, #986801)' },
  '.mt-code-name': { color: 'var(--mtCodeName, #4078f2)' },
  '.mt-code-comment': { color: 'var(--mtCodeComment, var(--editorColor50))', fontStyle: 'italic' },
  '.mt-bracket': { backgroundColor: 'var(--themeColor20)', outline: '1px solid var(--themeColor40)', borderRadius: '1px' },
  '.mt-bracket-unmatched': { backgroundColor: 'rgba(229, 72, 77, 0.3)', borderRadius: '1px' },
  '.mt-flash': { animation: 'mt-flash 1.4s ease-out', borderRadius: '2px' },
  // Matches of the find bar's search, and the one selected.
  '.cm-searchMatch': { backgroundColor: 'rgba(255, 196, 0, 0.3)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(255, 150, 0, 0.6)' },
  // The search panel, which is empty (see find.js).
  '.cm-panels.cm-panels-bottom': { height: '0', border: 'none' },
  '@keyframes mt-flash': {
    from: { backgroundColor: 'rgba(255, 196, 0, 0.3)' },
    to: { backgroundColor: 'rgba(255, 196, 0, 0)' }
  }
})
