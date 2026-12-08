// ArrowUp and ArrowDown never pass over a blank line.
//
// CodeMirror moves the caret a line up or down by looking for text half a
// line's height beyond the caret. A blank line drawn as a small gap (mt-gap,
// see theme.js) is about that high, so whether the look lands in it or beyond
// it comes down to a pixel of font metrics: on one machine the caret stopped
// on the blank line between two paragraphs and on another it went past. A
// blank line is a place in the text, so the caret stops there on every one.

import { EditorSelection } from '@codemirror/state'
import { keymap } from '@codemirror/view'

const moved = (view, range, forward) => {
  const to = view.moveVertically(range, forward)
  const { doc } = view.state
  const beside = doc.lineAt(range.head).number + (forward ? 1 : -1)
  const reached = doc.lineAt(to.head).number
  if (forward ? reached <= beside : reached >= beside) return to
  const line = doc.line(beside)
  if (line.text.trim() !== '') return to
  return EditorSelection.cursor(line.from, 1, undefined, to.goalColumn)
}

// What CodeMirror's cursorLineUp/Down and selectLineUp/Down do, with `moved`.
const lineCommand = (forward, extend) => (view) => {
  const { selection } = view.state
  // A selection collapses to its edge first: CodeMirror's own command does that.
  if (!extend && selection.ranges.some((range) => !range.empty)) return false
  const ranges = selection.ranges.map((range) => {
    const to = moved(view, range, forward)
    if (extend) return EditorSelection.range(range.anchor, to.head, to.goalColumn)
    return to.head !== range.head ? to : view.moveToLineBoundary(range, forward)
  })
  view.dispatch({ selection: EditorSelection.create(ranges, selection.mainIndex), scrollIntoView: true, userEvent: 'select' })
  return true
}

export const lineKeys = keymap.of([
  { key: 'ArrowUp', run: lineCommand(false, false), shift: lineCommand(false, true) },
  { key: 'ArrowDown', run: lineCommand(true, false), shift: lineCommand(true, true) }
])
