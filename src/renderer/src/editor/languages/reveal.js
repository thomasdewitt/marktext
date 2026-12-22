// Where the language layers show markup they otherwise hide, and formulas as
// their source: where an end of the selection is in or beside them
// (selectionEndIn). The selection that decides it (revealSelection) is the
// editor's, except while a pointer selection or an input method's
// composition is going on. Then it stays what it was when that began, so
// that the text does not move under the pointer between the clicks of a
// double or triple click or during a drag, nor around a composition. It
// catches up when the button is up and no further click can follow (the
// pointer has moved away, or DOUBLE_CLICK_MS has passed since the last
// press), at the first edit or keyboard move, or when the composition ends.

import { Facet, StateEffect, StateField } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'

// Hide markup where the selection is not, in both layers. false: all markup
// stays on screen, dimmed (formulas are still rendered away from the selection).
export const HIDE_MARKS = true

// How long after a press a second press still makes a double click. The
// systems' defaults are 400 ms (GNOME) and 500 ms (macOS, Windows).
const DOUBLE_CLICK_MS = 500
// How far the pointer may move between the presses of a double click.
const DOUBLE_CLICK_SLOP_PX = 4

/**
 * Whether an end of the selection, its anchor or its head, is in [from, to],
 * either edge included; or one of the ranges that show their markup anyway.
 *
 * @param {ReturnType<typeof revealSelection>} selection
 * @param {number} from
 * @param {number} to
 */
export const selectionEndIn = (selection, from, to) =>
  selection.ranges.some(({ anchor, head }) => (from <= head && head <= to) || (from <= anchor && anchor <= to)) ||
  (!!selection.also && firstEndingAt(selection.also, from)?.from <= to)

// The first of `ranges`, which are in order, that ends at `pos` or later.
const firstEndingAt = (ranges, pos) => {
  let low = 0
  let high = ranges.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (ranges[middle].to < pos) low = middle + 1
    else high = middle
  }
  return ranges[low]
}

/** Ranges whose markup shows wherever the selection is, [{ from, to }] in order: what a comparison marks (../compare.js). */
export const alsoRevealed = Facet.define({ combine: (values) => (values.length ? values[0] : null) })

const NO_CARET = []

const hold = StateEffect.define() // 'pointer' or 'compose'
const release = StateEffect.define()

// While a hold is on: { selection, reason }, the selection mapped through edits. Otherwise null.
const held = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(hold)) return value ?? { selection: tr.startState.selection, reason: effect.value }
      if (effect.is(release)) return null
    }
    if (value === null) return null
    if (tr.docChanged) {
      // An edit ends a hold, except the edits of the composition being held for.
      if (!(value.reason === 'compose' && tr.isUserEvent('input.type.compose'))) return null
      return { ...value, selection: value.selection.map(tr.changes) }
    }
    // A selection moved by anything but the pointer (keys, a jump) ends a pointer hold.
    if (tr.selection && value.reason === 'pointer' && !tr.isUserEvent('select.pointer')) return null
    return value
  }
})

/**
 * The selection that decides what is revealed.
 *
 * @param {import('@codemirror/state').EditorState} state A state with a layer's extension (`revealHold`).
 */
export const revealSelection = (state) => {
  const value = state.field(held, false)
  if (value === undefined) throw new Error('The layers show markup by revealSelection, which needs revealHold in the state')
  const selection = value === null ? state.selection : value.selection
  const also = state.facet(alsoRevealed)
  // Nobody types in a text shown only to be read.
  const ranges = state.facet(EditorView.editable) ? selection.ranges : NO_CARET
  return also || ranges === NO_CARET ? { ranges, also } : selection
}

/** Whether an update changed the selection that decides what is revealed. */
export const revealChanged = (update) =>
  update.startState.field(held) !== update.state.field(held) ||
  update.startState.facet(alsoRevealed) !== update.state.facet(alsoRevealed)

const holder = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.view = view
      this.press = null // { time, x, y } of the last primary button press
      this.timer = null
      this.document = view.dom.ownerDocument
      this.onMouseUp = () => this.mouseUp()
      this.onMouseMove = (event) => this.mouseMove(event)
      this.document.addEventListener('mouseup', this.onMouseUp, true)
      this.document.addEventListener('mousemove', this.onMouseMove, true)
    }

    holding(reason) {
      const value = this.view.state.field(held)
      return value !== null && value.reason === reason
    }

    release(reason) {
      clearTimeout(this.timer)
      this.timer = null
      if (this.holding(reason)) this.view.dispatch({ effects: release.of(null) })
    }

    mouseDown(event) {
      if (event.button !== 0) return
      clearTimeout(this.timer)
      this.timer = null
      this.press = { time: Date.now(), x: event.clientX, y: event.clientY }
      this.view.dispatch({ effects: hold.of('pointer') })
    }

    mouseUp() {
      if (!this.press || !this.holding('pointer')) return
      const wait = this.press.time + DOUBLE_CLICK_MS - Date.now()
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.release('pointer'), Math.max(0, wait))
    }

    mouseMove(event) {
      // With the button up, a pointer that has moved off makes no double click.
      if (event.buttons !== 0 || !this.press || !this.holding('pointer')) return
      if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > DOUBLE_CLICK_SLOP_PX) this.release('pointer')
    }

    compositionEnd() {
      // After the editor has read what the composition left in the page.
      setTimeout(() => {
        if (!this.view.composing) this.release('compose')
      }, 0)
    }

    destroy() {
      clearTimeout(this.timer)
      this.document.removeEventListener('mouseup', this.onMouseUp, true)
      this.document.removeEventListener('mousemove', this.onMouseMove, true)
    }
  },
  {
    eventObservers: {
      // Observers run before the editor's own handlers, so the hold starts before the click moves the selection.
      mousedown(event) {
        this.mouseDown(event)
      },
      compositionstart(event, view) {
        view.dispatch({ effects: hold.of('compose') })
      },
      compositionend() {
        this.compositionEnd()
      }
    }
  }
)

/** The extension that holds what is revealed during a pointer selection or a composition; part of each layer. */
export const revealHold = [held, holder]
