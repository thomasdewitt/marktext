// Load random documents into the editor and save them again. For every seed:
//   - nothing throws;
//   - what is saved, loaded and saved again comes back unchanged (a fixpoint), so a file
//     stops changing after its first save;
//   - what is saved reads as the same document as what was loaded: the editor's own
//     markdown parser renders both to the same HTML.
// MT_FUZZ_SEEDS=50000 npx vitest run roundTripFuzz   runs more seeds (about 18 s; much past that
// vitest runs out of memory keeping a result per seed).

import { describe, it, expect, beforeAll } from 'vitest'
import { loadMuya } from './headless'
import { randomMarkdown } from '../fuzz/markdownGen.mjs'

const SEEDS = Number(process.env.MT_FUZZ_SEEDS) || 10000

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
    ['two blank lines inside an item do not end the list', '- a\n  \n  b\n'],
    ['a heading in a tight item keeps the list tight', '- a\n  ## b\n- c\n'],
    ['a quote in a tight item keeps the list tight', '- a\n  > b\n- c\n'],
    ['code holding a fence line gets a longer fence', '````\n```js\n````\n'],
    ['HTML after text in a tight item keeps the list tight', '- a\n  </div>\n- b\n'],
    ['front matter keeps the indent of its first line', '---\n  a: b\n---\n\ntext\n'],
    ['code whose language has a backtick gets a tilde fence', '~~~`a`\nx\n~~~\n'],
    ['a line of backticks with a backtick after them opens no fence', '- ````a`\n  \n  ```\n  \n  ```\n'],
    ['blank lines inside a fence after such a line keep the item tight', '- ````a`\n  ```\n  x\n  \n  y\n  ```\n- b\n'],
    ['# and a no-break space is a paragraph, as CommonMark has it', '#\u00a0not a heading\n']
  ]
  it.each(cases)('%s', (_, markdown) => {
    expect(save(markdown, false)).toBe(markdown)
  })

  it('a list item split by two blank lines keeps its second paragraph', () => {
    expect(save('- a\n\n\n  b\n', false)).toBe('- a\n  \n  b\n')
  })
})

describe('a block tree changed by editing still saves', () => {
  it('a table whose row was removed by an edit saves the rows it has', () => {
    const cs = muya.createContentState()
    cs.importMarkdown('| h |\n| - |\n| a |\n| b |\n')
    const table = cs.blocks[0].children[0]
    const body = table.children[1]
    // An edit that deletes a selection across rows removes the row but leaves the
    // table's own row count as it was.
    cs.removeBlock(body.children[0])
    expect(muya.exportMarkdown(cs)).toBe('| h   |\n| --- |\n| b   |\n')
  })

  it('a table row an edit made longer or shorter than the header saves every cell', () => {
    const cs = muya.createContentState()
    cs.importMarkdown('| h | k |\n| - | - |\n| a | b |\n| c | d |\n')
    const [first, second] = cs.blocks[0].children[0].children[1].children
    // Moves the second row's last cell to the end of the first row.
    const cell = second.children[1]
    cs.removeBlock(cell)
    cs.appendChild(first, cell)
    expect(muya.exportMarkdown(cs)).toBe('| h   | k   |     |\n| --- | --- | --- |\n| a   | b   | d   |\n| c   |     |     |\n')
  })

  it('a list whose items came to have different bullets saves as one list', () => {
    const cs = muya.createContentState()
    cs.importMarkdown('- a\n- b\n\n1. c\n2. d\n')
    // An edit can give an item a bullet of its own; written out, it would start a new list.
    cs.blocks[0].children[1].bulletMarkerOrDelimiter = '*'
    cs.blocks[1].children[1].bulletMarkerOrDelimiter = ')'
    expect(muya.exportMarkdown(cs)).toBe('- a\n- b\n\n1. c\n2. d\n')
  })
})
