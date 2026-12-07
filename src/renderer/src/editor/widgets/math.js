// Inline math, rendered by KaTeX in place of its source.
//
// A language layer finds an inline formula (its delimiters and the TeX between
// them) and asks `inlineMath` how to show it. The answer is either one widget
// that replaces the whole formula, or, when an end of the selection is in or
// beside the formula (a selection that only passes over it leaves it
// rendered) or KaTeX cannot render it, marks over the source: the delimiters as
// `mt-syntax`, the TeX as `mt-tex`. The source is never changed and no error
// is shown; a formula that does not render simply stays source.
//
// Used by the LaTeX layer for `$…$` and `\(…\)`, and written so the Markdown
// layer can use it for its `$…$` unchanged.

import katex from 'katex'
import 'katex/contrib/mhchem'
import 'katex/dist/katex.min.css'
import { EditorSelection } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'
import { selectionEndIn } from '../languages/reveal'

const NO_MACROS = Object.freeze({})

// Rendered HTML (or null where KaTeX failed), per set of macros, per formula.
// The macros object is the key, so a document's cache lives as long as its
// definitions do not change. Each table is emptied when it grows past
// CACHE_LIMIT, which a long session of typing formulas can reach.
const CACHE_LIMIT = 5000
const rendered = new WeakMap()

/**
 * Render TeX as inline math.
 *
 * @param {string} tex The formula, without its delimiters.
 * @param {Record<string, string>} [macros] KaTeX macros, `{ '\\R': '\\mathbb{R}' }`.
 * @returns {string|null} KaTeX's HTML, or null when KaTeX cannot render the formula.
 */
export const renderMath = (tex, macros = NO_MACROS) => {
  let table = rendered.get(macros)
  if (!table) {
    table = new Map()
    rendered.set(macros, table)
  }
  if (table.has(tex)) return table.get(tex)
  if (table.size >= CACHE_LIMIT) table.clear()

  let html = null
  try {
    html = katex.renderToString(tex, {
      displayMode: false,
      throwOnError: true,
      strict: 'ignore',
      output: 'html',
      // KaTeX writes \gdef definitions into the macros it is given; a copy
      // keeps one formula from changing how the others render.
      macros: { ...macros }
    })
  } catch {
    html = null
  }
  table.set(tex, html)
  return html
}

/** A rendered formula standing in for its source. */
export class MathWidget extends WidgetType {
  /**
   * @param {string} tex The formula's TeX.
   * @param {string} html KaTeX's rendering of it.
   */
  constructor(tex, html) {
    super()
    this.tex = tex
    this.html = html
  }

  eq(other) {
    return other.tex === this.tex && other.html === this.html
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'mt-math'
    span.innerHTML = this.html
    return span
  }

  // Let the editor handle clicks: a click puts the caret beside the formula,
  // which touches it, so its source appears (once the click is over: ../languages/reveal.js).
  ignoreEvent() {
    return false
  }
}

/**
 * A double click on a rendered formula selects the whole formula, as a
 * double click on a word selects the word. (The editor's own would select
 * the delimiter beside the place the formula stands in.)
 */
export const formulaDoubleClick = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.detail !== 2 || event.button !== 0) return null
  const formula = event.target instanceof Element ? event.target.closest('.mt-math') : null
  if (!formula || !view.contentDOM.contains(formula)) return null
  // The places before and after the widget, read from its parent: the widget's own DOM gives only its start.
  const parent = formula.parentNode
  const index = Array.prototype.indexOf.call(parent.childNodes, formula)
  let from = view.posAtDOM(parent, index)
  let to = view.posAtDOM(parent, index + 1)
  return {
    get: () => EditorSelection.single(from, to),
    update(update) {
      if (!update.docChanged) return
      from = update.changes.mapPos(from, 1)
      to = update.changes.mapPos(to, -1)
    }
  }
})

/**
 * How to show one inline formula.
 *
 * @param {import('@codemirror/state').EditorState} state
 * @param {import('@codemirror/state').EditorSelection} selection The selection that decides
 *   what shows its source (the layer's revealSelection).
 * @param {{from: number, to: number, contentFrom: number, contentTo: number}} formula
 *   Document offsets: the formula with its delimiters is [from, to), the TeX is [contentFrom, contentTo).
 * @param {Record<string, string>} [macros]
 * @returns {Array<{from: number, to: number, class?: string, widget?: MathWidget}>}
 */
export const inlineMath = (state, selection, { from, to, contentFrom, contentTo }, macros = NO_MACROS) => {
  const tex = state.sliceDoc(contentFrom, contentTo)
  if (tex.trim() !== '' && !selectionEndIn(selection, from, to)) {
    const html = renderMath(tex, macros)
    if (html !== null) return [{ from, to, widget: new MathWidget(tex, html) }]
  }
  return mathSource(from, to, contentFrom, contentTo)
}

/** Marks that show a formula as styled source: delimiters dimmed, TeX as math. */
export const mathSource = (from, to, contentFrom, contentTo) => {
  const specs = []
  if (contentFrom > from) specs.push({ from, to: contentFrom, class: 'mt-syntax' })
  if (contentTo > contentFrom) specs.push({ from: contentFrom, to: contentTo, class: 'mt-tex' })
  if (to > contentTo) specs.push({ from: contentTo, to, class: 'mt-syntax' })
  return specs
}
