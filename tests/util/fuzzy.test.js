import { describe, expect, it } from 'vitest'
import { rank } from '../../src/renderer/src/util/fuzzy'

const ranked = (query, items) => rank(query, items, (text) => text)

describe('rank', () => {
  it('keeps everything, in order, for an empty query', () => {
    expect(ranked(' ', ['b', 'a'])).toEqual(['b', 'a'])
  })
  it('takes words in any order', () => {
    expect(ranked('tab new', ['Edit: New Tab', 'File: Save'])).toEqual(['Edit: New Tab'])
  })
  it('puts a run of letters before scattered ones, and drops far scattered ones', () => {
    expect(ranked('save', ['s a v e', 'File: Save', 'some words about very early things'])).toEqual(['File: Save', 's a v e'])
  })
})
