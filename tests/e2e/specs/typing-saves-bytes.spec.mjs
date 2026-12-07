// Typing into a note and saving it writes what was typed and nothing else:
// the rest of the file comes back byte for byte (table padding, math, front
// matter, an iframe), with the file's own line endings, byte order mark and
// last line, however the keys went in (pairs typed over, a list continued).

import fs from 'node:fs'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

let t
before(async () => {
  t = await startWith('')
})
after(() => t?.close())

/** Save with Ctrl+S and return the bytes on disk once the tab counts as saved. */
const save = async (file) => {
  await t.shortcut('Control+S')
  await until(() => t.isSaved(), 'the tab saved')
  return fs.readFileSync(file)
}
const bytes = (text) => Buffer.from(text, 'utf8')

const JOURNAL = [
  '# Friday',
  '',
  'Ran the cascade with $\\lambda = 2^{10}$ and the scaling held.',
  '',
  '| run | H    | C1   |',
  '| --- | ---- | ---- |',
  '| a   | 0.33 | 0.05 |',
  '',
  '- [ ] rerun with float64',
  '- [x] plot structure functions',
  '',
  '$$',
  'S_q(\\Delta x) \\propto \\Delta x^{\\zeta(q)} \\label{eq:sf}',
  '$$',
  ''
].join('\n')

test('a journal note: a new paragraph with math, a reference and bold, and a new task', async () => {
  const file = await t.openDocument(JOURNAL)
  await t.caretAtEndOf('the scaling held.')
  await t.press('Enter')
  await t.type('Next: compare $\\zeta(2)$ with **Kolmogorov**, see \\eqref{eq:sf}.')
  await t.caretAtEndOf('rerun with float64')
  await t.press('Enter')
  await t.type('check the C1 fit')
  const expected = JOURNAL.replace(
    'the scaling held.\n',
    'the scaling held.\n\nNext: compare $\\zeta(2)$ with **Kolmogorov**, see \\eqref{eq:sf}.\n'
  ).replace('- [ ] rerun with float64\n', '- [ ] rerun with float64\n- [ ] check the C1 fit\n')
  assert.deepEqual(await save(file), bytes(expected))
})

const BLOG = [
  '---',
  'title: "There is only one cloud"',
  'date: 2026-12-06',
  'tags: [clouds, scaling]',
  '---',
  '',
  'A cloud is a threshold on a field.[^1]',
  '',
  '<iframe src="https://example.com/plot.html" width="100%" height="400" data-max-height="600"></iframe>',
  '',
  '[^1]: Or so the argument goes.',
  ''
]

test('a blog post with CRLF line endings: an edit in the front matter and a new paragraph', async () => {
  const file = await t.openDocument(BLOG.join('\r\n'))
  await t.caretAfter('clouds, scaling')
  await t.type(', fields')
  await t.caretAtEndOf('threshold on a field.[^1]')
  await t.press('Enter')
  await t.type('The field comes first.')
  const expected = BLOG.map((line) => line.replace('clouds, scaling]', 'clouds, scaling, fields]'))
  expected.splice(7, 0, '', 'The field comes first.')
  assert.deepEqual(await save(file), bytes(expected.join('\r\n')))
})

test('a file whose last line has no newline keeps it so', async () => {
  const file = await t.openDocument('First line\n\nLast line without newline')
  await t.caretAtEndOf('Last line without newline')
  await t.type(' and more')
  assert.deepEqual(await save(file), bytes('First line\n\nLast line without newline and more'))
})

test('a file with a byte order mark keeps it, and what is typed beyond ASCII is UTF-8', async () => {
  const file = await t.openDocument('\uFEFF# Título\n\nCafé.\n')
  await t.caretAtEndOf('Café.')
  await t.type(' Ça va, 日本.')
  assert.deepEqual(await save(file), bytes('\uFEFF# Título\n\nCafé. Ça va, 日本.\n'))
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
