// Turning a layer's decorations into CodeMirror's.

import { describe, expect, it } from 'vitest'
import { toDecorationSet } from '@/editor/languages/decorationSet'

const marks = (set) => {
  const out = []
  set.between(0, 100, (from, to, deco) => { out.push([from, to, deco.spec.class, deco.spec.attributes]) })
  return out
}

describe('toDecorationSet', () => {
  it('gives a mark its class, and its tooltip when it has one', () => {
    const set = toDecorationSet([
      { from: 0, to: 2, class: 'mt-chip' },
      { from: 3, to: 5, class: 'mt-chip mt-unmatched', title: 'No [^a]: defines it.' }
    ])
    expect(marks(set)).toEqual([
      [0, 2, 'mt-chip', undefined],
      [3, 5, 'mt-chip mt-unmatched', { title: 'No [^a]: defines it.' }]
    ])
  })
})
