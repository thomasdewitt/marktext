// What the language layers share: turning the decorations a layer describes
// ({ from, to, class (and title) | widget | line | hide }) into CodeMirror's, for the lines on screen.

import { Decoration } from '@codemirror/view'

// Decorations are made once per class and reused.
const marks = new Map()
const hidden = Decoration.replace({})
const lineClasses = new Map()
const markFor = (cls, title) => {
  if (title) return Decoration.mark({ class: cls, attributes: { title } })
  if (!marks.has(cls)) marks.set(cls, Decoration.mark({ class: cls }))
  return marks.get(cls)
}
const lineFor = (cls) => {
  if (!lineClasses.has(cls)) lineClasses.set(cls, Decoration.line({ class: cls }))
  return lineClasses.get(cls)
}

/** Turn a layer's decorations into a CodeMirror decoration set. */
export const toDecorationSet = (specs) =>
  Decoration.set(
    specs.map((spec) => {
      if (spec.widget) return Decoration.replace({ widget: spec.widget }).range(spec.from, spec.to)
      if (spec.hide) return hidden.range(spec.from, spec.to)
      if (spec.line) return lineFor(spec.line).range(spec.from)
      return markFor(spec.class, spec.title).range(spec.from, spec.to)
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
