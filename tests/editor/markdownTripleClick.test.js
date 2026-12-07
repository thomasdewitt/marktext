// A triple click selects a line's text without its line break.

import { describe, expect, it } from 'vitest'
import { EditorState, Text } from '@codemirror/state'
import { tripleClick, linesBetween } from '@/editor/languages/markdown/tripleClick'
import { EditorView } from '@codemirror/view'

const DOC = Text.of(['One para.', '', 'Second para.', '', 'Third.'])
const at = (text) => DOC.toString().indexOf(text)
const picked = (range) => DOC.sliceString(range.from, range.to)

describe('Triple click: the lines it selects', () => {
  it('selects the clicked line without the break after it', () => {
    const range = linesBetween(DOC, at('para.') + 1, at('para.') + 1)
    expect(picked(range)).toBe('One para.')
    expect([range.anchor, range.head]).toEqual([0, 9])
  })

  it('extends by whole lines down and up, keeping the first line selected', () => {
    expect(picked(linesBetween(DOC, at('Second') + 2, at('Third')))).toBe('Second para.\n\nThird.')
    const up = linesBetween(DOC, at('Second') + 2, 1)
    expect(picked(up)).toBe('One para.\n\nSecond para.')
    expect(up.anchor).toBe(at('Second') + 'Second para.'.length)
  })
})

describe('Triple click: the mouse style', () => {
  const makeStyle = (detail, button = 0) => {
    const state = EditorState.create({ doc: DOC, extensions: tripleClick })
    const [style] = state.facet(EditorView.mouseSelectionStyle)
    // Coordinates stand for document positions here.
    const view = { state, posAtCoords: ({ x }) => x }
    return style(view, { detail, button, clientX: at('Second') + 3, clientY: 0 })
  }

  it('takes only the third click of the left button', () => {
    expect(makeStyle(1)).toBeNull()
    expect(makeStyle(2)).toBeNull()
    expect(makeStyle(3, 2)).toBeNull()
  })

  it('selects the clicked line, then the lines dragged over', () => {
    const style = makeStyle(3)
    expect(picked(style.get({ clientX: at('Second') + 3 }).main)).toBe('Second para.')
    expect(picked(style.get({ clientX: at('Third') }).main)).toBe('Second para.\n\nThird.')
  })
})
