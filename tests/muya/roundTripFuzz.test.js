// Load random documents into the editor and save them again. For every seed:
//   - nothing throws;
//   - what is saved, loaded and saved again comes back unchanged (a fixpoint), so a file
//     stops changing after its first save;
//   - what is saved reads as the same document as what was loaded: the editor's own
//     markdown parser renders both to the same HTML.
// MT_FUZZ_SEEDS=50000 npx vitest run roundTripFuzz   runs more seeds (about 15 s).

import { describe, it, expect, beforeAll } from 'vitest'
import { loadMuya } from './headless'
import { randomMarkdown } from '../fuzz/markdownGen.mjs'

const SEEDS = Number(process.env.MT_FUZZ_SEEDS) || 2000

let muya
let marked
beforeAll(async () => {
  muya = await loadMuya()
  marked = (await import('../../src/muya/lib/parser/marked/index.js')).default
})

/** Footnote ids count up across renders; whitespace between tags does not matter. */
const normalize = (html) =>
  html.replace(/(fnref|fn)\d+/g, '$1#').replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim()

const save = (markdown, footnote) =>
  muya.roundTrip(muya.createContentState({ footnote, trimUnnecessaryCodeBlockEmptyLines: true }), markdown)

describe('random documents survive a load and a save', () => {
  it.each(Array.from({ length: SEEDS }, (_, i) => i + 1))('seed %i', (seed) => {
    const footnote = seed % 2 === 0
    const markdown = randomMarkdown(seed, { footnote })
    const saved = save(markdown, footnote)
    expect(save(saved, footnote)).toBe(saved)
    expect(normalize(marked(saved, { footnote }))).toBe(normalize(marked(markdown, { footnote })))
  })
})

// Bugs the random documents found, each as the smallest document that showed it, in
// the form the editor writes (blank lines inside an item carry the item's indent).
describe('lists keep their spacing', () => {
  const cases = [
    ['a tight item holding a code fence stays tight', '- a\n  ```\n  x\n  ```\n- b\n'],
    ['a loose item holding a code fence stays loose', '- a\n  \n  ```\n  x\n  ```\n'],
    ['blank lines inside a fence do not make the list loose', '- a\n  ```\n  x\n  \n  y\n  ```\n- b\n'],
    ['a bullet list then an ordered list are both tight', '- b\n- c\n\n1. d\n2. e\n'],
    ['a change of bullet starts a new tight list', '- b\n- c\n\n* d\n'],
    ['a single last item is not loose because the file ends', '- a\n- b\n\n1. c\n'],
    ['two blank lines inside a fence stay inside it', '- a\n  ```\n  x\n  \n  \n    y\n  ```\n'],
    ['two blank lines inside an item do not end the list', '- a\n  \n  b\n']
  ]
  it.each(cases)('%s', (_, markdown) => {
    expect(save(markdown, false)).toBe(markdown)
  })

  it('a list item split by two blank lines keeps its second paragraph', () => {
    expect(save('- a\n\n\n  b\n', false)).toBe('- a\n  \n  b\n')
  })
})
