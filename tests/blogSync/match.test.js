// Sync between a blog page and its note (src/common/blogSync/match.js), on
// pages rendered as "Export as Blog Post" renders them
// (tests/blogSync/accuracy/harness.js).

import { describe, expect, it } from 'vitest'
import { contextAtIndex, readPage } from '../../src/common/blogSync/page'
import { noteContextAt, noteIndexOfClick, pageIndexOfContext } from '../../src/common/blogSync/match'
import { PLACEHOLDER } from '../../src/common/latex/syncMatch'
import { addGrades, gradeNote, pageElements, report } from './accuracy/harness'
import { randomMarkdown } from '../fuzz/markdownGen.mjs'

const NOTE = `---
title: Too many exponents
---
The structure of **scale invariant** things is determined by the values of
various [exponents](https://example.com/e "Exponents"). These exponents, such as
$D_f$ and $\\beta$, are defined through a power law[^1] between structure and scale.

![A cloud](images/cloud.png)

## Exponents of clouds

During my Ph.D. I've focused on two categories of exponents: geometrical exponents
for clouds, and statistical exponents for fields, $\\frac{1}{2} < H < 1$.

[^1]: A power law is $y \\propto x^a$.
`

const page = readPage(pageElements(NOTE))
// The index of the k-th character of `word` on the page, and in the note.
const onPage = (word, k = 0, from = 0) => page.text.indexOf(word, from) + k
const inNote = (word, k = 0) => NOTE.indexOf(word) + k
const click = (index) => noteIndexOfClick(NOTE, contextAtIndex(page, index))
const reveal = (index) => pageIndexOfContext(page, noteContextAt(NOTE, index))

describe('a click on the page', () => {
  it('puts the caret between the two characters clicked', () => {
    expect(click(onPage('invariant', 3))).toEqual({ index: inNote('invariant', 3), kind: 'text' })
    expect(click(onPage('statistical', 0)).index).toBe(inNote('statistical'))
    // In a heading, in link text, at the end of a word.
    expect(click(onPage('Exponents of', 4)).index).toBe(inNote('Exponents of', 4))
    expect(click(onPage('exponents', 9, page.text.indexOf('various'))).index).toBe(NOTE.indexOf('exponents](') + 9)
  })

  it('in math, lands on the letter KaTeX drew for it', () => {
    const hit = click(onPage('β'))
    expect(hit).toMatchObject({ kind: 'math' })
    expect(NOTE.slice(hit.index, hit.index + 5)).toBe('\\beta')
  })

  it('on a footnote number or a picture, lands on its reference', () => {
    const number = page.text.indexOf(PLACEHOLDER)
    expect(click(number)).toEqual({ index: inNote('[^1]'), kind: 'footnote' })
    const picture = page.text.indexOf(PLACEHOLDER, number + 1)
    expect(click(picture)).toEqual({ index: inNote('![A cloud]'), kind: 'image' })
  })

  it('still lands right in a note edited since the page was saved', () => {
    const edited = NOTE.replace('The structure of', 'Lately, the whole structure of').replace('two categories', 'three categories')
    expect(noteIndexOfClick(edited, contextAtIndex(page, onPage('geometrical', 4)))).toEqual({ index: edited.indexOf('geometrical') + 4, kind: 'text' })
  })

  it('gives null for words the note does not hold', () => {
    const other = readPage(pageElements('Quantum chromodynamics on a lattice with staggered fermions converges slowly.'))
    expect(noteIndexOfClick(NOTE, contextAtIndex(other, 20))).toBeNull()
  })
})

describe('a reveal from the note', () => {
  it('finds the caret’s place on the page', () => {
    expect(reveal(inNote('invariant', 3))).toEqual({ index: onPage('invariant', 3), generated: false })
    expect(reveal(inNote('scale.', 5)).index).toBe(onPage('scale.', 5))
  })

  it('from inside a footnote reference, finds its number', () => {
    expect(reveal(inNote('[^1]') + 2)).toEqual({ index: page.text.indexOf(PLACEHOLDER), generated: true })
  })
})

describe('accuracy on random documents', () => {
  it('places clicks and reveals between the right characters', () => {
    // A seeded corpus (tests/fuzz/markdownGen.mjs) with every construct in it.
    let total = null
    for (let seed = 1; seed <= 25; seed++) total = addGrades(total, gradeNote(randomMarkdown(seed, { footnote: true }), { samples: 40, seed }))
    const { all, text } = report('random documents', total)
    const share = (n) => n / all.n
    expect(all.n, text).toBeGreaterThan(600)
    expect(share(all.clickExact), text).toBeGreaterThan(0.98)
    expect(share(all.revealExact), text).toBeGreaterThan(0.98)
    expect(share(all.editedClick), text).toBeGreaterThan(0.98)
    expect(share(all.editedReveal), text).toBeGreaterThan(0.98)
    expect(total.generated.click / total.generated.n, text).toBeGreaterThan(0.9)
    expect(total.pointsOk, text).toBe(total.points)
  })
})
