// Code in the real app: a fence tagged with a language is coloured once its
// grammar has loaded (a chunk the built app imports on first use), a minted
// body in a .tex file too; a bracket beside the caret is marked with its
// partner in code and math, never in prose; and none of it changes the text.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const MARKDOWN = [
  'Prose (with brackets) and def.',
  '',
  '```python',
  'def area(r):  # circle',
  '    return [3.14 * r ** 2, "m2"]',
  '```',
  '',
  '```',
  'def plain(x): return x',
  '```',
  ''
].join('\n')

const TEX = [
  '\\documentclass{article}',
  '\\usepackage{minted}',
  '\\begin{document}',
  'Some prose.',
  '\\begin{equation}',
  '  E = \\frac{a}{b}',
  '\\end{equation}',
  '\\begin{minted}{python}',
  'import numpy',
  '\\end{minted}',
  '\\end{document}'
].join('\n')

let t
let win
let cache

const content = () => win.locator('.text-editor .cm-content')
const texts = (selector) => win.evaluate((s) => [...document.querySelectorAll(`.text-editor .cm-content ${s}`)].map((el) => el.textContent), selector)
const colourOf = (selector) => win.evaluate((s) => getComputedStyle(document.querySelector(`.text-editor .cm-content ${s}`)).color, selector)

before(async () => {
  // Opening a .tex builds it; the builds go to a throwaway cache.
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-code-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startWith(MARKDOWN)
  win = t.win
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('a python fence is coloured once its grammar loads; an untagged one and the prose are not', async () => {
  await until(async () => (await texts('.mt-code-keyword')).length > 0, 'keywords coloured')
  await t.settle()
  await t.shot('code-highlight-markdown')
  assert.deepEqual(await texts('.mt-code-keyword'), ['def', 'return'])
  assert.deepEqual(await texts('.mt-code-name'), ['area'])
  assert.deepEqual(await texts('.mt-code-comment'), ['# circle'])
  assert.deepEqual(await texts('.mt-code-number'), ['3.14', '2'])
  assert.deepEqual(await texts('.mt-code-string'), ['"m2"'])
  // Coloured, not the code's own colour.
  assert.notEqual(await colourOf('.mt-code-keyword'), await colourOf('.mt-code-string'))
  assert.equal(await t.markdown(), MARKDOWN)
  assert.deepEqual(t.errors(), [])
})

test('a bracket beside the caret is marked with its partner in code, not in prose', async () => {
  await t.caretAfter('2, "m2"]')
  await t.settle()
  assert.deepEqual(await texts('.mt-bracket'), ['[', ']'])
  // The arrow keys move it: at `def a|rea` no bracket is beside the caret; at
  // `def area|(` the one after it is matched.
  await t.caretAfter('def a')
  await t.settle()
  assert.deepEqual(await texts('.mt-bracket'), [])
  for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowRight')
  await t.settle()
  assert.deepEqual(await texts('.mt-bracket'), ['(', ')'])
  await t.caretAfter('(with brackets)')
  await t.settle()
  assert.deepEqual(await texts('.mt-bracket'), [])
  assert.deepEqual(await texts('.mt-bracket-unmatched'), [])
  assert.equal(await t.markdown(), MARKDOWN)
})

test('in a .tex file, a minted body is coloured and an equation\'s braces match', async () => {
  const file = path.join(t.workspace, 'paper.tex')
  fs.writeFileSync(file, TEX)
  await win.evaluate((filePath) => window.electron.ipcRenderer.send('mt::open-file', filePath, {}), file)
  await until(async () => (await texts('.mt-code-keyword')).join() === 'import', 'the minted body coloured')
  await t.caretAfter('\\frac{a}')
  await t.settle()
  await t.shot('code-highlight-latex')
  assert.deepEqual(await texts('.mt-bracket'), ['{', '}'])
  await t.caretAfter('Some prose.')
  await t.settle()
  assert.equal(await content().locator('.mt-bracket').count(), 0)
  assert.equal(await t.markdown(), TEX)
  assert.deepEqual(t.errors(), [])
})
