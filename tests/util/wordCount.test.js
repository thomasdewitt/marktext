import { describe, expect, it } from 'vitest'
import { wordCount } from '../../src/renderer/src/util/wordCount'

describe('wordCount', () => {
  it('counts words, paragraphs and characters', () => {
    expect(wordCount('One two.\n\nThree\nfour five.\n')).toEqual({ word: 5, paragraph: 2, character: 21, all: 27 })
  })

  it('counts a Chinese character as a word', () => {
    expect(wordCount('云 and 雨')).toEqual({ word: 3, paragraph: 1, character: 5, all: 7 })
  })

  it('counts nothing in nothing', () => {
    expect(wordCount('')).toEqual({ word: 0, paragraph: 0, character: 0, all: 0 })
  })
})
