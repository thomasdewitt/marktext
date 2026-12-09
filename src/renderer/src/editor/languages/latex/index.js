// The LaTeX layer: a .tex file read as mostly rendered prose, still its exact source.
//
// Prose is left alone (the editor's theme sets the reading font). Markup is
// dimmed, headings and emphasis are styled, citation and reference keys are
// chips, comments are comments, and inline formulas are rendered by KaTeX
// whenever the selection is not touching them. As in Markdown, the markup of
// styled text, \url, \verb and escapes is hidden while neither end of the
// selection is inside or beside it, a heading's while neither end is on its
// line, and an \href shows the braces of its text while an end is in or
// beside the link, its address only while an end is in or beside the address
// (HIDE_MARKS and the selection that decides, in ../reveal.js). Moving and
// deleting by word take hidden markup with the word beside it (../words.js).
// Citations and references keep their commands, which say what
// they print (\citet or \citep, \ref or \eqref). The preamble, every
// environment except the prose ones (itemize, abstract, theorem, ... see
// scan.js), \[…\] and $$…$$ are shown as source lines and never rendered.
//
// Cmd/Ctrl+click on \url or \href follows the link (links.js).
//
// The body of a minted or lstlisting environment is coloured by its language,
// and brackets are matched at the caret in source lines, formulas and verbatim
// bodies (code.js).
//
// Nothing here changes the document. `decorations` works out what a range
// looks like from the editor state alone; the view plugin asks it for the
// lines on screen after each edit, scroll or caret move.

import { ViewPlugin } from '@codemirror/view'
import { scanLine } from './scan'
import { latexStructure } from './structure'
import { formulaDoubleClick, inlineMath } from '../../widgets/math'
import { visibleDecorations } from '../decorationSet'
import { HIDE_MARKS, revealChanged, revealHold, revealSelection, selectionEndIn } from '../reveal'
import { latexLinks } from './links'
import { wordKeys } from '../words'
import { comments } from '../../comments'
import { bracketMatching } from '../brackets'
import { codeLanguageLoadedIn, codeLanguages } from '../code'
import { bracketRegion, codeColours } from './code'

export { outline } from './outline'

const HEADING_CLASSES = ['mt-h1', 'mt-h2', 'mt-h3', 'mt-h4']

/**
 * What to draw over the lines that [from, to] touches.
 *
 * @param {import('@codemirror/state').EditorState} state A state with the `latex()` extension.
 * @param {number} from
 * @param {number} to
 * @returns {Array<{from: number, to: number, class?: string, widget?: import('@codemirror/view').WidgetType, line?: string, hide?: true}>}
 *   Marks (`class`), replacing widgets (`widget`), line classes (`line`, with
 *   `from` the line's start and `to` equal to it) and hidden text (`hide`,
 *   each within one line), in no particular order.
 */
export const decorations = (state, from, to) => {
  const specs = describe(state, from, to)
  const selection = revealSelection(state)
  return specs
    .filter((spec) => !spec.hide || (HIDE_MARKS && !selectionEndIn(selection, spec.reveal[0], spec.reveal[1])))
    .concat(codeColours(state, state.field(latexStructure), from, to))
}

/**
 * The markup over the lines that [from, to] touches that hides away from the
 * selection, hidden or not: [{ from, to, reveal, whole }] in document offsets
 * (see scan.js). For ../words.js.
 */
export const hideableMarks = (state, from, to) => describe(state, from, to).filter((spec) => spec.hide)

/** Every decoration over the lines that [from, to] touches, with all hideable markup hidden. */
const describe = (state, from, to) => {
  const structure = state.field(latexStructure, false)
  if (!structure) throw new Error('LaTeX decorations need the latex() extension in the editor state')
  const doc = state.doc
  const specs = []
  const last = doc.lineAt(to).number
  for (let number = doc.lineAt(from).number; number <= last; number++) {
    const line = doc.line(number)
    const tokens = []
    scanLine(line.text, structure.lines[number - 1], tokens)
    for (const token of tokens) {
      const tokenFrom = line.from + token.from
      const tokenTo = line.from + token.to
      if (token.class) {
        specs.push({ from: tokenFrom, to: tokenTo, class: token.class })
      } else if (token.heading !== undefined) {
        const level = Math.max(0, Math.min(token.heading - structure.topDepth, HEADING_CLASSES.length - 1))
        specs.push({ from: tokenFrom, to: tokenTo, class: HEADING_CLASSES[level] })
      } else if (token.math) {
        const formula = {
          from: tokenFrom,
          to: tokenTo,
          contentFrom: line.from + token.math.contentFrom,
          contentTo: line.from + token.math.contentTo
        }
        for (const spec of inlineMath(state, revealSelection(state), formula, structure.macros)) specs.push(spec)
      } else if (token.reveal) {
        const offset = ([a, b]) => [line.from + a, line.from + b]
        specs.push({ from: tokenFrom, to: tokenTo, hide: true, reveal: offset(token.reveal), whole: token.whole && offset(token.whole) })
      } else if (token.line) {
        specs.push({ from: line.from, to: line.from, line: token.line })
      }
    }
  }
  return specs
}

/**
 * Whether a `$` typed at `pos` would not open a formula: the place is already
 * inside one ($…$, \(…\), \[…\], $$…$$) or in verbatim text. False in a state
 * without the `latex()` extension.
 */
export const isLiteral = (state, pos) => {
  const structure = state.field(latexStructure, false)
  if (!structure) return false
  const line = state.doc.lineAt(pos)
  const start = structure.lines[line.number - 1]
  if (start.mode === 'display' || start.mode === 'verbatim' || start.math) return true
  const tokens = []
  scanLine(line.text, start, tokens)
  const at = pos - line.from
  return tokens.some((token) => token.math && token.from < at && at < token.to)
}

const latexView = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = visibleDecorations(view, decorations)
    }

    update(update) {
      // The selection decides which formulas and markup show their source;
      // code is coloured once its language has loaded.
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        revealChanged(update) ||
        codeLanguageLoadedIn(update)
      ) {
        this.decorations = visibleDecorations(update.view, decorations)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

const latexBrackets = bracketMatching((state, at) => bracketRegion(state, state.field(latexStructure), at))

/** Everything the editor needs for a .tex file. */
export const latex = () => [
  latexStructure,
  latexView,
  codeLanguages,
  latexBrackets,
  latexLinks,
  revealHold,
  formulaDoubleClick,
  wordKeys(hideableMarks),
  comments({ line: '%' })
]
