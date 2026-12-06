import { describe, expect, it } from 'vitest'
import { Text } from '@codemirror/state'
import { toOffset, toPosition } from '@/editor/positions'

const doc = Text.of(['first', '', 'third line'])

describe('editor positions', () => {
  it('names an offset by line and column, and back', () => {
    expect(toPosition(doc, 0)).toEqual({ line: 1, column: 0 })
    expect(toPosition(doc, 5)).toEqual({ line: 1, column: 5 })
    expect(toPosition(doc, 6)).toEqual({ line: 2, column: 0 })
    expect(toPosition(doc, 9)).toEqual({ line: 3, column: 2 })
    for (let offset = 0; offset <= doc.length; offset++) {
      expect(toOffset(doc, toPosition(doc, offset))).toBe(offset)
    }
  })

  it('moves a position outside the text to the nearest place inside it', () => {
    expect(toOffset(doc, { line: 0, column: 3 })).toBe(3)
    expect(toOffset(doc, { line: 99, column: 0 })).toBe(7)
    expect(toOffset(doc, { line: 1, column: 99 })).toBe(5)
    expect(toOffset(doc, { line: 3, column: -2 })).toBe(7)
    expect(toOffset(doc, { line: 2 })).toBe(6)
  })
})
