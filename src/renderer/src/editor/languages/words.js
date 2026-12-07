// Moving and deleting by word (Ctrl+Arrow and Ctrl+Backspace/Delete, Alt on
// macOS) where a layer hides markup: the marks of a span count as part of the
// word they touch, so crossing a bold word is one press however its marks are
// written, and deleting a word takes its marks with it when it takes the whole
// span, and otherwise leaves them where they are (never one mark of a pair).
//
// The marks passed over are a layer's hideable marks that belong to a span
// (`whole`), except the marks of a span the caret is strictly inside: those
// are on screen, and are characters like any other there. Otherwise a word is
// what CodeMirror's own commands take as one (the same character classes,
// the same rules at line ends), read from the text with those marks left out.
//
//   extensions: [wordKeys(hideableMarks)]   with the layer's hideableMarks(state, from, to)

import { CharCategory, EditorSelection, Prec, findClusterBreak } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { HIDE_MARKS } from './reveal'

/** The text as word commands read it from one caret: the marks it passes over, line by line. */
class WordText {
  /**
   * @param {import('@codemirror/state').EditorState} state
   * @param {(state, from: number, to: number) => Array<{from: number, to: number, whole?: [number, number]}>} marksOf
   * @param {number} head The caret the command starts from.
   */
  constructor(state, marksOf, head) {
    this.state = state
    this.marksOf = marksOf
    this.head = head
    this.byLine = new Map()
  }

  /** The marks passed over on a line, in order. */
  marks(line) {
    if (!this.byLine.has(line.number)) {
      const inside = ({ whole }) => whole[0] < this.head && this.head < whole[1]
      const marks = this.marksOf(this.state, line.from, line.to).filter((mark) => mark.whole && !inside(mark))
      this.byLine.set(line.number, marks.sort((a, b) => a.from - b.from))
    }
    return this.byLine.get(line.number)
  }

  /**
   * `pos` moved over the marks that start at it (forward) or end at it
   * (backward), all of them or, with `belongs`, those `belongs(mark)` accepts.
   */
  skip(pos, forward, belongs = () => true) {
    const marks = this.marks(this.state.doc.lineAt(pos))
    let moved = true
    while (moved) {
      moved = false
      for (const mark of marks) {
        if ((forward ? mark.from : mark.to) === pos && belongs(mark)) {
          pos = forward ? mark.to : mark.from
          moved = true
        }
      }
    }
    return pos
  }

  /**
   * Where a word that ends at `pos` really ends: forward, past the marks that
   * close spans begun before it; backward, past those that open spans going
   * on after it. Marks that open the next word (or close the one before) stay
   * on the far side.
   */
  settle(pos, forward) {
    return this.skip(pos, forward, ({ whole }) => (forward ? whole[0] < pos : whole[1] > pos))
  }

  /** The character next to `pos` (marks passed over): { from, to, char }, '\n' for a line break, or null at the document's edge. */
  next(pos, forward) {
    const from = this.skip(pos, forward)
    const line = this.state.doc.lineAt(from)
    if (from === (forward ? line.to : line.from)) {
      if (line.number === (forward ? this.state.doc.lines : 1)) return null
      return { from, to: from + (forward ? 1 : -1), char: '\n' }
    }
    const to = findClusterBreak(line.text, from - line.from, forward) + line.from
    return { from, to, char: this.state.sliceDoc(Math.min(from, to), Math.max(from, to)) }
  }
}

/** Where moving by one group from `start` ends, as EditorView.moveByGroup reads groups. */
const groupEnd = (text, start, forward) => {
  const categorize = text.state.charCategorizer(start)
  let cat = null
  let pos = start
  for (let step = text.next(pos, forward); step; step = text.next(pos, forward)) {
    const nextCat = categorize(step.char)
    if (cat === null) cat = nextCat
    else {
      if (cat === CharCategory.Space) cat = nextCat
      if (cat !== nextCat) break
    }
    pos = step.to
  }
  return text.settle(pos, forward)
}

/** Where deleting by one group from `head` ends, as deleteGroupBackward and deleteGroupForward read groups. */
const deletionEnd = (text, head, forward) => {
  const { state } = text
  const categorize = state.charCategorizer(head)
  let pos = head
  let cat = null
  for (;;) {
    const step = text.next(pos, forward)
    if (!step || step.char === '\n') {
      // At the line's end: only a deletion that has taken nothing yet takes the line break.
      if (pos === head && step) pos = step.to
      break
    }
    const nextCat = categorize(step.char)
    if (cat !== null && nextCat !== cat) break
    if (step.char !== ' ' || pos !== head) cat = nextCat
    pos = step.to
  }
  return pos === head ? pos : text.settle(pos, forward)
}

/**
 * What deleting [from, to] removes: all of it, but for the marks of spans
 * whose text is not all inside it, which stay.
 */
const deletion = (text, from, to) => {
  const { doc } = text.state
  const inRange = (a, b) => from <= a && b <= to
  const keep = []
  for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
    for (const mark of text.marks(line)) {
      if (!inRange(mark.from, mark.to)) continue
      // The span's text: its extent less its marks, which may be on other lines.
      const [start, end] = mark.whole
      const marks = []
      for (let l = doc.lineAt(start); l.from <= end; l = doc.line(l.number + 1)) {
        marks.push(...text.marks(l).filter((other) => other.whole[0] === start && other.whole[1] === end))
        if (l.number === doc.lines) break
      }
      let at = start
      let allInside = true
      for (const other of marks) {
        if (other.from > at && !inRange(at, other.from)) allInside = false
        at = Math.max(at, other.to)
      }
      if (end > at && !inRange(at, end)) allInside = false
      if (!allInside) keep.push(mark)
    }
    if (line.to >= to || line.number === doc.lines) break
  }
  const changes = []
  let at = from
  for (const mark of keep) {
    if (mark.from > at) changes.push({ from: at, to: mark.from })
    at = mark.to
  }
  if (to > at) changes.push({ from: at, to })
  return changes
}

const moveBy = (marksOf, forward, extend) => ({ state, dispatch }) => {
  if (!HIDE_MARKS) return false
  const selection = EditorSelection.create(
    state.selection.ranges.map((range) => {
      if (!extend && !range.empty) return EditorSelection.cursor(forward ? range.to : range.from)
      const head = groupEnd(new WordText(state, marksOf, range.head), range.head, forward)
      return extend ? EditorSelection.range(range.anchor, head) : EditorSelection.cursor(head)
    }),
    state.selection.mainIndex
  )
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

const deleteBy = (marksOf, forward) => ({ state, dispatch }) => {
  // A selection is deleted as it is, by the editor's own command.
  if (!HIDE_MARKS || state.selection.ranges.some((range) => !range.empty)) return false
  const result = state.changeByRange((range) => {
    const text = new WordText(state, marksOf, range.head)
    const end = deletionEnd(text, range.head, forward)
    const from = Math.min(range.head, end)
    const to = Math.max(range.head, end)
    if (from === to) return { range }
    const changes = state.changes(deletion(text, from, to))
    return { changes, range: EditorSelection.cursor(changes.mapPos(from, 1)) }
  })
  dispatch(state.update(result, { scrollIntoView: true, userEvent: forward ? 'delete.forward' : 'delete.backward' }))
  return true
}

/**
 * The word keys for a layer, ahead of the editor's own.
 *
 * @param {(state, from: number, to: number) => Array<{from: number, to: number, whole?: [number, number]}>} marksOf
 *   The layer's hideable marks on the lines [from, to] touches.
 */
export const wordKeys = (marksOf) =>
  Prec.high(
    keymap.of([
      { key: 'Mod-ArrowLeft', mac: 'Alt-ArrowLeft', run: moveBy(marksOf, false, false), shift: moveBy(marksOf, false, true), preventDefault: true },
      { key: 'Mod-ArrowRight', mac: 'Alt-ArrowRight', run: moveBy(marksOf, true, false), shift: moveBy(marksOf, true, true), preventDefault: true },
      { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: deleteBy(marksOf, false) },
      { key: 'Mod-Delete', mac: 'Alt-Delete', run: deleteBy(marksOf, true) }
    ])
  )

// For the tests: the commands without the keymap.
export const wordCommands = (marksOf) => ({
  cursorWordLeft: moveBy(marksOf, false, false),
  cursorWordRight: moveBy(marksOf, true, false),
  selectWordLeft: moveBy(marksOf, false, true),
  selectWordRight: moveBy(marksOf, true, true),
  deleteWordBackward: deleteBy(marksOf, false),
  deleteWordForward: deleteBy(marksOf, true)
})
