// Cmd/Ctrl+/ comments out the lines a selection touches, and the same keys
// bring them back: % in LaTeX, one <!-- … --> around the lines in Markdown.

import { describe, expect, it } from 'vitest'
import { EditorSelection } from '@codemirror/state'
import { toggleLinesComment } from '@/editor/comments'
import { latexState } from './latexHelpers'
import { mdState } from './markdownHelpers'

// The text after the command, run on `state`; null when it did nothing.
const toggled = (state) => {
  let next = null
  toggleLinesComment({ state, dispatch: (tr) => (next = tr.state) })
  return next
}

// A selection from the middle of `from` to the middle of `to` (two words of the text).
const selecting = (makeState, doc, from, to) => {
  const state = makeState(doc)
  const anchor = doc.indexOf(from) + 1
  const head = doc.indexOf(to) + 1
  return state.update({ selection: EditorSelection.range(anchor, head) }).state
}

describe('Cmd/Ctrl+/ in LaTeX', () => {
  const doc = 'First line.\nSecond line.\nThird line.\n'
  it('puts % at the start of each line the selection touches, and takes it off again', () => {
    const once = toggled(selecting(latexState, doc, 'irst', 'econd'))
    expect(once.doc.toString()).toBe('% First line.\n% Second line.\nThird line.\n')
    expect(toggled(once).doc.toString()).toBe(doc)
  })
  it('with no selection, comments the caret\'s line', () => {
    const state = latexState(doc, doc.indexOf('Third') + 2)
    expect(toggled(state).doc.toString()).toBe('First line.\nSecond line.\n% Third line.\n')
  })
})

describe('Cmd/Ctrl+/ in Markdown', () => {
  const doc = 'First line.\n\nSecond line.\nThird line.\n'
  it('puts one HTML comment around the whole lines the selection touches, and takes it off again', () => {
    const once = toggled(selecting((text) => mdState(text), doc, 'econd', 'hird'))
    expect(once.doc.toString()).toBe('First line.\n\n<!-- Second line.\nThird line. -->\n')
    expect(toggled(once).doc.toString()).toBe(doc)
  })
})
