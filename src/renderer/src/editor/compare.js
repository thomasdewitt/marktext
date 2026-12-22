// Two versions of a document side by side: the old one in an editor nobody
// types in, the new one in the editor in use, or in another like the first.
//
// What differs is tinted in both. Where one version has less, a hatched gap
// takes the room, so that equal text stands at equal height, and the two
// scroll as one. The gaps are widgets: neither text is changed.
//
// CodeMirror's merge package finds the differences (Chunk: a run of lines
// that differ, with what changed inside them; A is the old version, B the
// new). Its MergeView is not used: it insists on making both editors itself,
// and the new version is the app's one editor, with its tabs and its undo.

import { StateEffect, StateField, RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view'
import { Chunk } from '@codemirror/merge'
import { alsoRevealed } from './languages/reveal'

// A long document rewritten from end to end is compared roughly rather than slowly.
const LIMITS = { scanLimit: 1000, timeout: 150 }

const setChunks = StateEffect.define()
const setGaps = StateEffect.define()

class Gap extends WidgetType {
  constructor(height, hatched) {
    super()
    this.height = height
    this.hatched = hatched
  }

  eq(other) {
    return other.height === this.height && other.hatched === this.hatched
  }

  toDOM() {
    const gap = document.createElement('div')
    gap.className = this.hatched ? 'mt-diff-gap' : 'mt-diff-level'
    gap.style.height = `${this.height}px`
    return gap
  }

  updateDOM(dom) {
    dom.className = this.hatched ? 'mt-diff-gap' : 'mt-diff-level'
    dom.style.height = `${this.height}px`
    return true
  }

  get estimatedHeight() {
    return this.height
  }

  ignoreEvent() {
    return false
  }
}

// A chunk as one side has it: its place, and the places of its changes.
const sideOf = (chunk, isNew) =>
  isNew
    ? { from: chunk.fromB, to: chunk.toB, end: chunk.endB, changes: chunk.changes.map((c) => [chunk.fromB + c.fromB, chunk.fromB + c.toB]) }
    : { from: chunk.fromA, to: chunk.toA, end: chunk.endA, changes: chunk.changes.map((c) => [chunk.fromA + c.fromA, chunk.fromA + c.toA]) }
const isEmpty = ({ from, to }) => from === to

// The tints of one side, and the ranges whose markup has to show: a change
// from `*` to `**` is nowhere to be seen while marks are hidden.
const readChunks = (doc, chunks, isNew) => {
  const line = Decoration.line({ class: isNew ? 'mt-diff-new' : 'mt-diff-old' })
  const word = Decoration.mark({ class: isNew ? 'mt-diff-new-word' : 'mt-diff-old-word' })
  const tints = new RangeSetBuilder()
  const revealed = []
  for (const chunk of chunks) {
    const side = sideOf(chunk, isNew)
    if (isEmpty(side)) continue
    // In lines with no counterpart everything is new, and no word more than another.
    const places = isEmpty(sideOf(chunk, !isNew)) ? [] : side.changes.map(([from, to]) => [Math.min(from, side.end), Math.min(to, side.end)])
    const words = places.filter(([from, to]) => to > from)
    let next = 0
    for (let at = side.from; at <= Math.min(side.end, doc.length); ) {
      const { from, to } = doc.lineAt(at)
      tints.add(from, from, line)
      // Each word on its own line, in order after the line's own mark.
      while (next < words.length && words[next][0] <= to) {
        const [wordFrom, wordTo] = words[next]
        if (Math.min(wordTo, to) > Math.max(wordFrom, from)) tints.add(Math.max(wordFrom, from), Math.min(wordTo, to), word)
        if (wordTo > to) break
        next++
      }
      at = to + 1
    }
    for (const [from, to] of places) revealed.push({ from, to })
  }
  return { chunks, tints: tints.finish(), revealed }
}

const chunkField = (original, isNew) =>
  StateField.define({
    create: (state) => readChunks(state.doc, original ? Chunk.build(original, state.doc, LIMITS) : [], isNew),
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(setChunks)) return readChunks(tr.state.doc, effect.value, isNew)
      if (!tr.docChanged || !original) return value
      return readChunks(tr.state.doc, Chunk.updateB(value.chunks, original, tr.state.doc, tr.changes, LIMITS), isNew)
    },
    provide: (field) => [
      EditorView.decorations.from(field, ({ tints }) => tints),
      alsoRevealed.from(field, ({ revealed }) => revealed)
    ]
  })

const gapField = StateField.define({
  create: () => Decoration.none,
  update(gaps, tr) {
    for (const effect of tr.effects) if (effect.is(setGaps)) return effect.value
    return gaps.map(tr.changes)
  },
  provide: (field) => EditorView.decorations.from(field)
})

/** Where the gap that ends a chunk goes on one side: { at, side }, after a line, or before the first. */
const gapPlace = (doc, side) => {
  const { from, end } = side
  if (!isEmpty(side)) return { at: doc.lineAt(Math.min(end, doc.length)).to, side: 1 }
  return from === 0 ? { at: 0, side: -1 } : { at: doc.lineAt(Math.min(from - 1, doc.length)).to, side: 1 }
}

// The heights of one side, as they are without its gaps.
const heightsOf = (view) => {
  const gaps = view.state.field(gapField)
  const { doc } = view.state
  // The gaps before and after the line at `pos`.
  const gapsAt = (from, to) => {
    let before = 0
    let after = 0
    gaps.between(from, to, (at, _to, { spec }) => {
      if (spec.side < 0 && at === from) before += spec.widget.height
      if (spec.side > 0 && at === to) after += spec.widget.height
    })
    return { before, after }
  }
  const line = (pos) => {
    const { from, to } = doc.lineAt(Math.min(pos, doc.length))
    const block = view.lineBlockAt(from)
    const { before, after } = gapsAt(from, to)
    return { top: block.top + before, bottom: block.bottom - after }
  }
  return {
    line,
    /** Where a chunk begins: at its first line, or at the gap that stands for it. */
    top: (side) => {
      if (!isEmpty(side)) return line(side.from).top
      return side.from === 0 ? 0 : line(side.from - 1).bottom
    },
    height: (side) => (isEmpty(side) ? 0 : line(side.end).bottom - line(side.from).top)
  }
}

/**
 * Compare the documents of two editors (editor/index.js) until `destroy`.
 *
 * @param {object} options
 * @param {object} options.old The editor with the old version.
 * @param {object} options.current The editor with the new one. It can be typed in.
 * @param {() => void} [options.onChange] The differences, or the heights they stand at, have changed.
 * @param {() => void} [options.onScroll]
 */
export const compare = ({ old, current, onChange, onScroll }) => {
  const a = old.view
  const b = current.view
  const newChunks = chunkField(a.state.doc, true)
  const oldChunks = chunkField(null, false)
  const chunks = () => b.state.field(newChunks).chunks
  let frame = 0
  // The one the reader is in; the other follows it. Told by what they do and
  // not by scroll events, which also come from CodeMirror's own corrections.
  let leader = b

  const align = () => {
    const heights = { a: heightsOf(a), b: heightsOf(b) }
    const gaps = { a: [], b: [] }
    // A gap on whichever side is lower, so that what follows is level again.
    const level = (sideA, sideB, hatched) => {
      const difference = Math.round((heights.b.height(sideB) - heights.a.height(sideA)) * 10) / 10
      if (Math.abs(difference) < 1) return
      const [doc, side, list] = difference > 0 ? [a.state.doc, sideA, gaps.a] : [b.state.doc, sideB, gaps.b]
      const place = gapPlace(doc, side)
      list.push(Decoration.widget({ widget: new Gap(Math.abs(difference), hatched), block: true, side: place.side }).range(place.at))
    }
    for (const chunk of chunks()) level(sideOf(chunk, false), sideOf(chunk, true), true)
    // The caret's line shows its marks and can be a row longer than its twin.
    const caretLine = b.state.doc.lineAt(b.state.selection.main.head)
    const twin = toOld(caretLine.from)
    if (twin !== null) {
      const twinLine = a.state.doc.lineAt(twin)
      const side = ({ from, to }) => ({ from, to: to + 1, end: to })
      level(side(twinLine), side(caretLine), false)
    }
    let changed = false
    for (const [view, list] of [[a, gaps.a], [b, gaps.b]]) {
      const next = Decoration.set(list, true)
      if (sameGaps(view.state.field(gapField), next)) continue
      view.dispatch({ effects: setGaps.of(next) })
      changed = true
    }
    follow()
    if (onChange) onChange()
    return changed
  }

  // The place in one version of an unchanged line's start in the other, or null inside a chunk.
  const across = (pos, fromNew) => {
    let shift = 0
    for (const chunk of chunks()) {
      const here = sideOf(chunk, fromNew)
      const there = sideOf(chunk, !fromNew)
      if (pos < here.from) break
      if (pos < here.to) return null
      shift = there.to - here.to
    }
    return pos + shift
  }
  const toOld = (pos) => across(pos, true)

  // Bring the follower to where the leader is: what is at the top of one is at the top of the other.
  const follow = () => {
    const other = leader === a ? b : a
    const isNew = leader === b
    const here = heightsOf(leader)
    const there = heightsOf(other)
    const y = leader.scrollDOM.scrollTop - leader.documentPadding.top
    const { from } = leader.state.doc.lineAt(leader.lineBlockAtHeight(y).from)
    const twin = across(from, isNew)
    let offset
    if (twin !== null) {
      offset = there.line(twin).top - here.line(from).top
    } else {
      const chunk = chunks().find((each) => from >= sideOf(each, isNew).from && from < sideOf(each, isNew).to)
      offset = there.top(sideOf(chunk, !isNew)) - here.top(sideOf(chunk, isNew))
    }
    const top = Math.max(0, leader.scrollDOM.scrollTop + offset)
    if (Math.abs(other.scrollDOM.scrollTop - top) >= 1) other.scrollDOM.scrollTop = top
  }

  const schedule = () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0
        align()
      })
    }
  }

  const scrolled = () => {
    follow()
    if (onScroll) onScroll()
  }
  const LEADING = ['wheel', 'mousedown', 'keydown', 'touchstart']
  const leadA = () => { leader = a }
  const leadB = () => { leader = b }
  const listen = (method) => {
    for (const [view, lead] of [[a, leadA], [b, leadB]]) {
      view.scrollDOM[method]('scroll', scrolled, { passive: true })
      for (const event of LEADING) view.scrollDOM[method](event, lead, { passive: true, capture: true })
    }
  }

  /** To the next difference from the caret (direction 1), or the one before (-1), round the ends. */
  const goToChange = (direction) => {
    const all = chunks()
    if (!all.length) return false
    const { doc } = b.state
    const line = doc.lineAt(b.state.selection.main.head).from
    const chunk =
      direction > 0
        ? all.find(({ fromB }) => fromB > line) ?? all[0]
        : all.findLast(({ fromB, toB }) => fromB < line && toB <= line) ?? all.at(-1)
    // Its first line with something on it.
    let target = Math.min(chunk.fromB, doc.length)
    while (!doc.lineAt(target).length && doc.lineAt(target).to + 1 < chunk.endB) target = doc.lineAt(target).to + 1
    leader = b
    b.dispatch({ selection: { anchor: target }, effects: EditorView.scrollIntoView(target, { y: 'center' }) })
    b.focus()
    return true
  }

  const shared = [
    gapField,
    keymap.of([
      { key: 'F7', run: () => goToChange(1), shift: () => goToChange(-1) }
    ])
  ]
  old.setComparison([oldChunks, shared, EditorView.updateListener.of((update) => {
    if (update.heightChanged || update.geometryChanged) schedule()
  })])
  current.setComparison([newChunks, shared, EditorView.updateListener.of((update) => {
    const { chunks: found } = update.state.field(newChunks)
    if (update.startState.field(newChunks, false)?.chunks !== found) a.dispatch({ effects: setChunks.of(found) })
    if (update.docChanged || update.selectionSet) leader = b
    if (update.heightChanged || update.geometryChanged || update.docChanged || update.selectionSet) schedule()
  })])
  a.dispatch({ effects: setChunks.of(chunks()) })
  listen('addEventListener')
  schedule()

  return {
    goToChange,

    /** Scroll both to `top`, in the new version's pixels. */
    scrollTo(top) {
      leader = b
      b.scrollDOM.scrollTop = top
    },

    /** Lines added and removed. */
    counts() {
      const lines = (doc, side) => (isEmpty(side) ? 0 : doc.lineAt(Math.min(side.end, doc.length)).number - doc.lineAt(side.from).number + 1)
      let added = 0
      let removed = 0
      for (const chunk of chunks()) {
        added += lines(b.state.doc, sideOf(chunk, true))
        removed += lines(a.state.doc, sideOf(chunk, false))
      }
      return { added, removed }
    },

    /** Where each difference stands: [{ top, bottom, added, removed }], in pixels from the top of the text. */
    places() {
      const heights = { a: heightsOf(a), b: heightsOf(b) }
      return chunks().map((chunk) => {
        const sideA = sideOf(chunk, false)
        const sideB = sideOf(chunk, true)
        const top = heights.b.top(sideB)
        return {
          top,
          bottom: top + Math.max(heights.a.height(sideA), heights.b.height(sideB)),
          added: !isEmpty(sideB),
          removed: !isEmpty(sideA)
        }
      })
    },

    destroy() {
      cancelAnimationFrame(frame)
      listen('removeEventListener')
      old.setComparison([])
      current.setComparison([])
    }
  }
}

const sameGaps = (one, other) => {
  if (one.size !== other.size) return false
  const x = one.iter()
  const y = other.iter()
  for (; x.value; x.next(), y.next()) {
    if (x.from !== y.from || x.value.spec.side !== y.value.spec.side || x.value.spec.widget.hatched !== y.value.spec.widget.hatched) return false
    if (Math.abs(x.value.spec.widget.height - y.value.spec.widget.height) >= 0.5) return false
  }
  return true
}
