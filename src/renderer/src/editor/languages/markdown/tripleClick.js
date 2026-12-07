// A triple click selects a line's text, as Muya selected a paragraph's, and
// not the line break after it: typing over the selection then replaces the
// paragraph and keeps the blank line that parts it from the next. Dragging on
// after the third click extends the selection by whole lines.

import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** The lines from the one at `start` to the one at `pos`, anchored at the far end of the first. */
export const linesBetween = (doc, start, pos) => {
  const first = doc.lineAt(start)
  const last = doc.lineAt(pos)
  return pos < first.from ? EditorSelection.range(first.to, last.from) : EditorSelection.range(first.from, last.to)
}

export const tripleClick = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.detail !== 3 || event.button !== 0) return null
  const at = (mouse) => view.posAtCoords({ x: mouse.clientX, y: mouse.clientY }, false)
  let start = at(event)
  return {
    get: (current) => EditorSelection.create([linesBetween(view.state.doc, start, at(current))]),
    update(update) {
      if (update.docChanged) start = update.changes.mapPos(start)
    }
  }
})
