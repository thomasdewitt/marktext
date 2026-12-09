// The Markdown layer: a .md file read as mostly rendered text, still its exact source.
//
// Prose is left alone (the editor's theme sets the reading font). Markup is
// dimmed, and the markup of inline spans and headings is hidden where the
// selection is not; headings, emphasis, inline code, links and the HTML tags
// Muya writes for underline, highlight, sub- and superscript are styled;
// inline formulas are rendered while the selection is away from them; task
// boxes are checkboxes; images are shown below their line. Code, display
// math, tables, HTML blocks and front matter are source lines.
// (decorations.js, images.js; what is away from the selection, ../reveal.js)
//
// Editing: Enter starts a new paragraph, and Shift+Enter breaks the line
// (enter.js); in a list, task list or quote Enter continues it, and on an
// empty item ends it; Backspace just after an item's marker removes the marker
// (the text stays in the item above); Tab and Shift-Tab indent and outdent
// list items (lists.js). A triple click selects a line without its line
// break (tripleClick.js). The formatting and paragraph commands for the menus
// are in commands.js. Cmd/Ctrl+click follows a link (links.js). Moving and
// deleting by word take hidden marks with the word beside them (../words.js).
// Fenced code tagged with a language is coloured, and brackets in code and
// math are matched at the caret (../code.js, ../brackets.js).

import { Prec } from '@codemirror/state'
import { ViewPlugin, keymap } from '@codemirror/view'
import { LanguageSupport, syntaxTree } from '@codemirror/language'
import { deleteMarkupBackward } from '@codemirror/lang-markdown'
import { markdownSyntax } from './syntax'
import { bracketRegion, decorations, hideableMarks } from './decorations'
import { documentPath, images } from './images'
import { indentListItem, outdentListItem } from './lists'
import { insertNewline, insertSoftBreak } from './enter'
import { tripleClick } from './tripleClick'
import { comments } from '../../comments'
import { markdownLinks } from './links'
import { visibleDecorations } from '../decorationSet'
import { revealChanged, revealHold } from '../reveal'
import { wordKeys } from '../words'
import { formulaDoubleClick } from '../../widgets/math'
import { bracketMatching } from '../brackets'
import { codeLanguageLoadedIn, codeLanguages } from '../code'

export { decorations } from './decorations'
export { outline } from './outline'
export { commands, activeFormats, activeParagraphs } from './commands'

const markdownView = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = visibleDecorations(view, decorations)
    }

    update(update) {
      // The selection decides which formulas and task boxes show their
      // source; the tree grows as the background parse goes on; code is
      // coloured once its language has loaded.
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        revealChanged(update) ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        codeLanguageLoadedIn(update)
      ) {
        this.decorations = visibleDecorations(update.view, decorations)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

const markdownBrackets = bracketMatching(bracketRegion)

const markdownKeys = Prec.high(
  keymap.of([
    { key: 'Enter', run: insertNewline },
    { key: 'Shift-Enter', run: insertSoftBreak },
    { key: 'Backspace', run: deleteMarkupBackward },
    { key: 'Tab', run: indentListItem },
    { key: 'Shift-Tab', run: outdentListItem }
  ])
)

/**
 * Everything the editor needs for a .md file.
 *
 * @param {object} [options]
 * @param {string|null} [options.pathname] The file's path; relative image paths are read against its folder.
 * @param {boolean} [options.superSubScript] Read ^x^ and ~x~ as superscript and subscript
 *   (the preference of the same name, which the export follows).
 * @param {boolean} [options.footnote] Read [^label] and [^label]: as footnotes (the preference).
 */
export const markdown = ({ pathname = null, superSubScript = true, footnote = true } = {}) => [
  new LanguageSupport(markdownSyntax({ superSubScript, footnote })),
  documentPath.of(pathname),
  markdownView,
  codeLanguages,
  markdownBrackets,
  images,
  markdownKeys,
  tripleClick,
  markdownLinks,
  revealHold,
  formulaDoubleClick,
  wordKeys(hideableMarks),
  comments({ block: { open: '<!--', close: '-->' } })
]
