// The words of a PDF page and their character positions, read from pdf.js's
// operator list (src/renderer/src/components/pdfPreview/pageText.js). The
// operator lists here are written by hand: what pdf.js gives for a TeX page,
// cut down to the operators that move text.

import { describe, expect, it } from 'vitest'
import { contextOf, CONTEXT_WORDS, mediaHeight, pageGlyphs, pageWords, wordAt } from '../../src/renderer/src/components/pdfPreview/pageText'

// pdf.js's operator ids, by name (the values do not matter, only that they differ).
const OPS = Object.fromEntries(
  [
    'save',
    'restore',
    'transform',
    'paintFormXObjectBegin',
    'paintFormXObjectEnd',
    'beginText',
    'endText',
    'setFont',
    'setCharSpacing',
    'setWordSpacing',
    'setHScale',
    'setLeading',
    'setTextRise',
    'moveText',
    'setLeadingMoveText',
    'setTextMatrix',
    'nextLine',
    'showText',
    'showSpacedText',
    'nextLineShowText',
    'nextLineSetSpacingShowText'
  ].map((name, i) => [name, i + 1])
)

const FONT = { fontMatrix: [0.001, 0, 0, 0.001, 0, 0] }
const fontOf = () => FONT

// A glyph as pdf.js gives it: its text and its advance in glyph units (1000 to the em here).
const g = (unicode, width = 500) => ({ unicode, width, isSpace: unicode === ' ' })
const glyphsOf = (text, width) => [...text].map((ch) => g(ch, ch === ' ' ? 250 : width))

// An operator list from [name, args] pairs.
const ops = (...list) => ({ fnArray: list.map(([name]) => OPS[name]), argsArray: list.map(([, args]) => args) })

const HEIGHT = 792
const line = (text, { x = 72, y = 700, size = 10 } = {}) => [
  ['beginText', null],
  ['setFont', ['F1', size]],
  ['setTextMatrix', [1, 0, 0, 1, x, y]],
  ['showText', [glyphsOf(text)]]
]

describe('pageGlyphs', () => {
  it('places each glyph at its origin and advance, as the canvas draws it', () => {
    const glyphs = pageGlyphs(ops(...line('ab c')), OPS, fontOf)
    expect(glyphs.map((x) => x.text)).toEqual(['a', 'b', ' ', 'c'])
    expect(glyphs.map((x) => x.x)).toEqual([72, 77, 82, 84.5])
    expect(glyphs.every((x) => x.y === 700 && x.size === 10 && !x.inForm)).toBe(true)
    expect(glyphs[0].advance).toBeCloseTo(5)
    expect(glyphs[2].advance).toBeCloseTo(2.5)
  })

  it('reads TJ numbers as kerns (thousandths of the font size, to the left)', () => {
    const list = ops(['beginText', null], ['setFont', ['F1', 10]], ['setTextMatrix', [1, 0, 0, 1, 0, 0]], ['showSpacedText', [[g('a'), -333, g('b'), 100, g('c')]]])
    const glyphs = pageGlyphs(list, OPS, fontOf)
    expect(glyphs[1].x).toBeCloseTo(5 + 3.33)
    expect(glyphs[2].x).toBeCloseTo(5 + 3.33 + 5 - 1)
  })

  it('applies word and character spacing, horizontal scaling and the leading', () => {
    const list = ops(
      ['beginText', null],
      ['setFont', ['F1', 10]],
      ['setTextMatrix', [1, 0, 0, 1, 0, 100]],
      ['setWordSpacing', [2]],
      ['setCharSpacing', [1]],
      ['showText', [glyphsOf('a b')]],
      ['setHScale', [50]],
      ['setLeading', [12]],
      ['nextLineShowText', [glyphsOf('cd')]]
    )
    const glyphs = pageGlyphs(list, OPS, fontOf)
    // a: 5 + 1; space: 2.5 + 2 + 1; b starts at 6 + 5.5.
    expect(glyphs.map((x) => x.x).slice(0, 3)).toEqual([0, 6, 11.5])
    // The next line: 12 below, advances halved.
    expect(glyphs[3]).toMatchObject({ text: 'c', x: 0, y: 88 })
    expect(glyphs[4].x).toBeCloseTo(3)
  })

  it('follows the transformation matrix, saved and restored, and marks text inside a form', () => {
    const list = ops(
      ['save', null],
      ['transform', [2, 0, 0, 2, 10, 20]],
      ...line('a', { x: 1, y: 1 }),
      ['restore', null],
      ['paintFormXObjectBegin', [[1, 0, 0, 1, 100, 200], null]],
      ...line('b', { x: 0, y: 0 }),
      ['paintFormXObjectEnd', null],
      ...line('c', { x: 0, y: 0 })
    )
    const [a, b, c] = pageGlyphs(list, OPS, fontOf)
    expect(a).toMatchObject({ x: 12, y: 22, size: 20, inForm: false })
    expect(a.advance).toBeCloseTo(10)
    expect(b).toMatchObject({ x: 100, y: 200, inForm: true })
    expect(c).toMatchObject({ x: 0, y: 0, inForm: false })
  })

  it('expands ligatures into the letters they stand for', () => {
    const [fi] = pageGlyphs(ops(['beginText', null], ['setFont', ['F1', 10]], ['showText', [[g('ﬁ', 556)]]]), OPS, fontOf)
    expect(fi.text).toBe('fi')
  })
})

describe('pageWords', () => {
  const wordsOf = (...list) => pageWords(pageGlyphs(ops(...list), OPS, fontOf), HEIGHT)

  it('splits at spaces and gives every character boundary, in the SyncTeX frame', () => {
    const words = wordsOf(...line('ab cd'))
    expect(words.map((w) => w.text)).toEqual(['ab', 'cd'])
    expect(words[0].edges).toEqual([72, 77, 82])
    expect(words[1].edges).toEqual([84.5, 89.5, 94.5])
    // y down from the media box's top: the baseline at 792 - 700.
    expect(words[0]).toMatchObject({ x: 72, width: 10, baseline: 92, y: 92 - 7.5, height: 10 })
  })

  it('splits at a gap wider than a kern even without a space glyph, and keeps a kern inside a word', () => {
    const words = wordsOf(['beginText', null], ['setFont', ['F1', 10]], ['setTextMatrix', [1, 0, 0, 1, 0, 0]], ['showSpacedText', [[g('a'), 30, g('b'), -333, g('c')]]])
    expect(words.map((w) => w.text)).toEqual(['ab', 'c'])
  })

  it('starts a new word on a new line', () => {
    const words = wordsOf(...line('ab'), ...line('cd', { x: 82, y: 688 }))
    expect(words.map((w) => w.text)).toEqual(['ab', 'cd'])
  })

  it('keeps a superscript in its word and raises the word top', () => {
    const words = wordsOf(...line('x'), ['setTextRise', [4]], ['setFont', ['F1', 7]], ['showText', [glyphsOf('2')]])
    expect(words.map((w) => w.text)).toEqual(['x2'])
    expect(words[0].height).toBeCloseTo(14)
  })

  it('shares a ligature’s advance among its letters', () => {
    const words = wordsOf(['beginText', null], ['setFont', ['F1', 10]], ['setTextMatrix', [1, 0, 0, 1, 0, 0]], ['showText', [[g('ﬁ', 600), g('t')]]])
    expect(words[0].text).toBe('fit')
    expect(words[0].edges).toEqual([0, 3, 6, 11])
  })
})

describe('wordAt', () => {
  const words = pageWords(pageGlyphs(ops(...line('one two'), ...line('three', { y: 688 })), OPS, fontOf), HEIGHT)

  it('finds the word and the nearest character boundary', () => {
    // "two" spans 89.5 to 104.5; its boundaries are every 5 points.
    expect(wordAt(words, 96, 90)).toEqual({ index: 1, offset: 1 })
    expect(wordAt(words, 104, 90)).toEqual({ index: 1, offset: 3 })
    expect(wordAt(words, 73, 102)).toEqual({ index: 2, offset: 0 })
  })

  it('prefers the word on the clicked line to a nearer one beside it', () => {
    // Left of "one", on its line: "one" rather than "three" below.
    expect(wordAt(words, 66, 90).index).toBe(0)
  })

  it('gives null when no word is within reach', () => {
    expect(wordAt(words, 400, 400)).toBeNull()
    expect(wordAt([], 0, 0)).toBeNull()
  })
})

describe('contextOf', () => {
  it('carries the clicked word and up to CONTEXT_WORDS words each side', () => {
    const words = Array.from({ length: 40 }, (_, i) => ({ text: `w${i}` }))
    const context = contextOf(words, 20, 1)
    expect(context.word).toBe('w20')
    expect(context.offset).toBe(1)
    expect(context.before).toHaveLength(CONTEXT_WORDS)
    expect(context.before.at(-1)).toBe('w19')
    expect(context.after[0]).toBe('w21')
    expect(contextOf(words, 1, 0, 3)).toEqual({ word: 'w1', offset: 0, before: ['w0'], after: ['w2', 'w3', 'w4'] })
  })
})

describe('mediaHeight', () => {
  it('is the crop box’s top plus its bottom margin (a crop box centred on the media box)', () => {
    expect(mediaHeight([0, 0, 612, 792])).toBe(792)
    // Copernicus trims 3 mm (8.504 pt) all round an A4 media box.
    expect(mediaHeight([8.504, 8.504, 586.772, 833.386])).toBeCloseTo(841.89)
  })
})
