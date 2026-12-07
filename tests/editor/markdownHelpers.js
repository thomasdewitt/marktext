// Shared by the Markdown layer's tests: an editor state with the layer, fully
// parsed, and its decorations as readable [text, what] pairs.

import { EditorSelection, EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { decorations, markdown } from '@/editor/languages/markdown'

/**
 * A state whose syntax tree covers the whole document (an editor parses
 * the rest in the background; a test has no background).
 */
export const parsed = (state) => {
  if (!ensureSyntaxTree(state, state.doc.length, 1e9)) throw new Error('the parse did not finish')
  // An empty transaction hands the finished tree to the state.
  return state.update({}).state
}

/**
 * A state with the Markdown layer. The caret is at the end unless `caret`
 * (an offset, or [anchor, head]) says otherwise; `|` in the text marks it too.
 */
export const mdState = (doc, { caret, ...options } = {}) => {
  const bar = doc.indexOf('|')
  if (caret === undefined && bar >= 0 && options.bar !== false) {
    doc = doc.slice(0, bar) + doc.slice(bar + 1)
    caret = bar
  }
  delete options.bar
  const selection = Array.isArray(caret) ? EditorSelection.range(caret[0], caret[1]) : EditorSelection.cursor(caret ?? doc.length)
  return parsed(EditorState.create({ doc, selection, extensions: markdown(options) }))
}

/** Text with `|` where the main selection's head is (and `«` at its anchor when it is a range). */
export const withCaret = (state) => {
  const { anchor, head } = state.selection.main
  const doc = state.doc.toString()
  if (anchor === head) return doc.slice(0, head) + '|' + doc.slice(head)
  const marks = [[anchor, '«'], [head, '|']].sort((a, b) => b[0] - a[0])
  let text = doc
  for (const [at, mark] of marks) text = text.slice(0, at) + mark + text.slice(at)
  return text
}

/**
 * The decorations over the whole document, sorted, as [source text, what]
 * pairs: ['**', 'mt-syntax'], ['**', 'hidden'], ['$x$', 'widget x'], ['[ ]', 'task'],
 * [2, 'line mt-source'].
 */
export const decorated = (state, from = 0, to = state.doc.length) =>
  decorations(state, from, to)
    .sort((a, b) => a.from - b.from || b.to - a.to)
    .map((spec) => {
      if (spec.line) return [state.doc.lineAt(spec.from).number, `line ${spec.line}`]
      if (spec.hide) return [state.sliceDoc(spec.from, spec.to), 'hidden']
      if (spec.widget && 'tex' in spec.widget) return [state.sliceDoc(spec.from, spec.to), `widget ${spec.widget.tex}`]
      if (spec.widget) return [state.sliceDoc(spec.from, spec.to), spec.widget.checked ? 'task done' : 'task']
      return [state.sliceDoc(spec.from, spec.to), spec.class]
    })

/** The text marked with a class. */
export const marked = (state, cls) =>
  decorated(state)
    .filter(([, what]) => what === cls)
    .map(([text]) => text)

/** The line numbers with a line class. */
export const linesWith = (state, cls) =>
  decorated(state)
    .filter(([, what]) => what === `line ${cls}`)
    .map(([number]) => number)

/**
 * Run a command on a state: the state after it (the same state when it took
 * the key and changed nothing), or null when it did not apply.
 */
export const run = (command, state) => {
  let next = state
  const applied = command({ state, dispatch: (transaction) => (next = transaction.state) })
  return applied ? parsed(next) : null
}
