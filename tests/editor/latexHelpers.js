// Shared by the LaTeX layer's tests: an editor state with the layer, and its
// decorations as readable [text, what] pairs.

import { EditorSelection, EditorState } from '@codemirror/state'
import { decorations, latex } from '@/editor/languages/latex'

/**
 * A state with the LaTeX layer. The caret is at the end unless `caret` (an
 * offset, or [anchor, head]) says otherwise.
 */
export const latexState = (doc, caret = doc.length) =>
  EditorState.create({
    doc,
    extensions: latex(),
    selection: Array.isArray(caret) ? EditorSelection.range(caret[0], caret[1]) : EditorSelection.cursor(caret)
  })

/**
 * The decorations over the whole document, sorted, as [source text, class]
 * pairs: ['\\section{', 'mt-syntax'], ['\\section{', 'hidden'], ['$x$', 'widget x'],
 * [2, 'line mt-source'].
 * A line decoration is [line number, 'line <class>'].
 */
export const decorated = (state, from = 0, to = state.doc.length) =>
  decorations(state, from, to)
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map((spec) => {
      if (spec.line) return [state.doc.lineAt(spec.from).number, `line ${spec.line}`]
      if (spec.hide) return [state.sliceDoc(spec.from, spec.to), 'hidden']
      if (spec.widget) return [state.sliceDoc(spec.from, spec.to), `widget ${spec.widget.tex}`]
      return [state.sliceDoc(spec.from, spec.to), spec.class]
    })

/** The line numbers shown as source. */
export const sourceLines = (state) =>
  decorated(state)
    .filter(([, what]) => what === 'line mt-source')
    .map(([number]) => number)

/** The text marked with a class. */
export const marked = (state, cls) =>
  decorated(state)
    .filter(([, what]) => what === cls)
    .map(([text]) => text)
