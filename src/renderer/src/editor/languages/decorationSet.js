// What the language layers share: turning the decorations a layer describes
// ({ from, to, class | widget | line | hide }) into CodeMirror's, for the lines on screen.

import { Decoration } from '@codemirror/view'

// Decorations are made once per class and reused.
const marks = new Map()
const hidden = Decoration.replace({})
const lineClasses = new Map()
const markFor = (cls) => {
  if (!marks.has(cls)) marks.set(cls, Decoration.mark({ class: cls }))
  return marks.get(cls)
}
const lineFor = (cls) => {
  if (!lineClasses.has(cls)) lineClasses.set(cls, Decoration.line({ class: cls }))
  return lineClasses.get(cls)
}

/**
 * Whether an end of the selection, its anchor or its head, is in [from, to],
 * either edge included: where a layer shows markup it otherwise hides.
 */
export const selectionEndIn = (selection, from, to) =>
  selection.ranges.some(({ anchor, head }) => (from <= head && head <= to) || (from <= anchor && anchor <= to))

/** Turn a layer's decorations into a CodeMirror decoration set. */
export const toDecorationSet = (specs) =>
  Decoration.set(
    specs.map((spec) => {
      if (spec.widget) return Decoration.replace({ widget: spec.widget }).range(spec.from, spec.to)
      if (spec.hide) return hidden.range(spec.from, spec.to)
      if (spec.line) return lineFor(spec.line).range(spec.from)
      return markFor(spec.class).range(spec.from, spec.to)
    }),
    true
  )

/**
 * The decorations of the lines on screen.
 *
 * @param {import('@codemirror/view').EditorView} view
 * @param {(state: import('@codemirror/state').EditorState, from: number, to: number) => Array<object>} decorations
 *   A layer's `decorations`, which covers whole lines.
 */
export const visibleDecorations = (view, decorations) => {
  const specs = []
  let decoratedTo = -1 // a line shared by two visible ranges is decorated once
  for (let { from, to } of view.visibleRanges) {
    if (from <= decoratedTo) from = decoratedTo + 1
    if (from > to) continue
    for (const spec of decorations(view.state, from, to)) specs.push(spec)
    decoratedTo = view.state.doc.lineAt(to).to
  }
  return toDecorationSet(specs)
}
