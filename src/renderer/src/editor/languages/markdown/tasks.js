// Task list items: `- [ ] to do` and `- [x] done`. The `[ ]` is drawn as a
// checkbox, and clicking it ticks or unticks the item by changing the one
// character between the brackets.

import { WidgetType } from '@codemirror/view'

const TASK_MARKER = /^\[[ xX]\]$/

/**
 * The edit that ticks or unticks the task whose `[ ]` starts at `at`.
 *
 * @param {import('@codemirror/state').EditorState} state
 * @param {number} at Where the marker's `[` is.
 * @returns {import('@codemirror/state').TransactionSpec|null} null when there is no marker at `at`.
 */
export const toggleTask = (state, at) => {
  const marker = state.sliceDoc(at, at + 3)
  if (!TASK_MARKER.test(marker)) return null
  return {
    changes: { from: at + 1, to: at + 2, insert: marker[1] === ' ' ? 'x' : ' ' },
    userEvent: 'input.toggle'
  }
}

/** A checkbox standing in for a task's `[ ]` or `[x]`. */
export class TaskWidget extends WidgetType {
  /** @param {boolean} checked */
  constructor(checked) {
    super()
    this.checked = checked
  }

  eq(other) {
    return other.checked === this.checked
  }

  toDOM(view) {
    const box = document.createElement('span')
    box.className = 'mt-task'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = this.checked
    // The click changes the source, and the source redraws the box; the
    // editor keeps its focus and selection.
    input.addEventListener('mousedown', (event) => event.preventDefault())
    input.addEventListener('click', (event) => {
      event.preventDefault()
      const spec = toggleTask(view.state, view.posAtDOM(box))
      if (spec) view.dispatch(spec)
    })
    box.appendChild(input)
    return box
  }

  // The checkbox handles its own clicks.
  ignoreEvent() {
    return true
  }
}
