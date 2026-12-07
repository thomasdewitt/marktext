// The LaTeX layer: a .tex file read as mostly rendered prose, still its exact source.
//
// Prose is left alone (the editor's theme sets the reading font). Markup is
// dimmed, headings and emphasis are styled, citation and reference keys are
// chips, comments are comments, and inline formulas are rendered by KaTeX
// whenever the selection is not touching them. The preamble, every
// environment except the prose ones (itemize, abstract, theorem, ... see
// scan.js), \[…\] and $$…$$ are shown as source lines and never rendered.
//
// Cmd/Ctrl+click on \url or \href follows the link (links.js).
//
// Nothing here changes the document. `decorations` works out what a range
// looks like from the editor state alone; the view plugin asks it for the
// lines on screen after each edit, scroll or caret move.

import { ViewPlugin } from '@codemirror/view'
import { scanLine } from './scan'
import { latexStructure } from './structure'
import { inlineMath } from '../../widgets/math'
import { visibleDecorations } from '../decorationSet'
import { latexLinks } from './links'

export { outline } from './outline'

const HEADING_CLASSES = ['mt-h1', 'mt-h2', 'mt-h3', 'mt-h4']

/**
 * What to draw over the lines that [from, to] touches.
 *
 * @param {import('@codemirror/state').EditorState} state A state with the `latex()` extension.
 * @param {number} from
 * @param {number} to
 * @returns {Array<{from: number, to: number, class?: string, widget?: import('@codemirror/view').WidgetType, line?: string}>}
 *   Marks (`class`), replacing widgets (`widget`) and line classes (`line`,
 *   with `from` the line's start and `to` equal to it), in no particular order.
 */
export const decorations = (state, from, to) => {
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
        for (const spec of inlineMath(state, formula, structure.macros)) specs.push(spec)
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
      // The selection decides which formulas show their source.
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.decorations = visibleDecorations(update.view, decorations)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

/** Everything the editor needs for a .tex file. */
export const latex = () => [latexStructure, latexView, latexLinks]
