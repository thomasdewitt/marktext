// What the LaTeX layer knows about the whole document, kept up to date edit by edit.
//
//   lines        lines[k] is the scanner state at the start of line k + 1
//                (lines[doc.lines] is the state at the end). Decorating a line
//                needs only its own text and this state.
//   hasPreamble  whether the document has a \begin{document}
//   topDepth     the depth of its shallowest heading (see outline.js)
//   macros       its \newcommand and friends, for KaTeX (see macros.js)
//   definitions  where those definitions are, so an edit inside one is noticed
//
// An edit re-reads the edited lines and then the lines below them only until
// their starting state is what it was before. Typing in a paragraph re-reads
// one line. The whole document is read again only for the rarer edits that
// can change the rest: one that touches \begin{document}, a definition, a
// heading command, or opens an environment that runs on.

import { StateField } from '@codemirror/state'
import { firstState, hasPreamble, sameState, scanLine } from './scan'
import { lineHeadings, topDepth } from './outline'
import { findMacros, mentionsDefinition, sameMacros } from './macros'

const scanAll = (doc, preamble) => {
  let state = firstState(preamble)
  const lines = [state]
  for (const text of doc.iterLines()) {
    state = scanLine(text, state)
    lines.push(state)
  }
  return lines
}

/** The depths of the headings on a line that starts in `start`, as a short key. */
const headingKey = (text, start) => lineHeadings(text, start).map((token) => token.heading).join(',')

/**
 * Re-read lines from `first` on, after an edit that replaced old lines
 * first..lastOld (of `before`) with new lines first..lastNew (of `doc`).
 *
 * @returns {{ lines: Array, headingsChanged: boolean }} The new line states,
 *   and whether any heading appeared, went or changed depth: on the edited
 *   lines, or on a line below whose starting state the edit changed.
 */
const rescan = (oldLines, before, doc, first, lastOld, lastNew) => {
  const shift = lastNew - lastOld
  let oldHeadings = ''
  let n = first
  for (const text of before.iterLines(first, lastOld + 1)) oldHeadings += headingKey(text, oldLines[n++ - 1]) + ';'

  const lines = oldLines.slice(0, first)
  let newHeadings = ''
  let headingsMoved = false
  let state = oldLines[first - 1] // the state at the start of line n
  n = first
  for (const text of doc.iterLines(first)) {
    if (n <= lastNew) newHeadings += headingKey(text, state) + ';'
    else if (headingKey(text, state) !== headingKey(text, oldLines[n - 1 - shift])) headingsMoved = true
    state = scanLine(text, state) // now the state at the start of line n + 1
    if (n >= lastNew && sameState(state, oldLines[n - shift])) {
      return { lines: lines.concat(oldLines.slice(n - shift)), headingsChanged: headingsMoved || oldHeadings !== newHeadings }
    }
    lines.push(state)
    n++
  }
  return { lines, headingsChanged: headingsMoved || oldHeadings !== newHeadings }
}

const create = (doc) => {
  const text = doc.toString()
  const preamble = hasPreamble(text)
  const lines = scanAll(doc, preamble)
  const { macros, definitions } = findMacros(text)
  return { lines, hasPreamble: preamble, topDepth: topDepth(doc.iterLines(), lines), macros, definitions }
}

const update = (value, transaction) => {
  if (!transaction.docChanged) return value
  const before = transaction.startState.doc
  const doc = transaction.state.doc

  // The span of lines the edit touched, before and after it.
  let fromA = Infinity
  let toA = 0
  let toB = 0
  transaction.changes.iterChangedRanges((changeFromA, changeToA, changeFromB, changeToB) => {
    fromA = Math.min(fromA, changeFromA)
    toA = Math.max(toA, changeToA)
    toB = Math.max(toB, changeToB)
  })
  const first = before.lineAt(fromA).number
  const lastOld = before.lineAt(toA).number
  const lastNew = doc.lineAt(toB).number
  const oldText = before.sliceString(before.line(first).from, before.line(lastOld).to)
  const newText = doc.sliceString(doc.line(first).from, doc.line(lastNew).to)

  let preamble = value.hasPreamble
  if (oldText.includes('begin') || newText.includes('begin')) {
    if (/begin[ \t]*\{document/.test(oldText) || /begin[ \t]*\{document/.test(newText)) preamble = hasPreamble(doc.toString())
  }
  let lines
  let headingsChanged = true
  if (preamble === value.hasPreamble) ({ lines, headingsChanged } = rescan(value.lines, before, doc, first, lastOld, lastNew))
  else lines = scanAll(doc, preamble)

  const top = headingsChanged ? topDepth(doc.iterLines(), lines) : value.topDepth

  let { macros, definitions } = value
  const touchesDefinition = definitions.some(([from, to]) => from <= toA && fromA <= to)
  if (touchesDefinition || mentionsDefinition(oldText) || mentionsDefinition(newText)) {
    const found = findMacros(doc.toString())
    if (!sameMacros(found.macros, macros)) macros = found.macros
    definitions = found.definitions
  } else if (definitions.length) {
    definitions = definitions.map(([from, to]) => [transaction.changes.mapPos(from), transaction.changes.mapPos(to)])
  }

  return { lines, hasPreamble: preamble, topDepth: top, macros, definitions }
}

export const latexStructure = StateField.define({
  create: (state) => create(state.doc),
  update
})
