// The LaTeX layer in the real app: a .tex file reads as rendered prose (headings,
// emphasis, citation chips, KaTeX formulas, source lines for environments),
// a formula shows its source when the caret reaches it, and the file is never
// changed by any of that.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

const MAIN = [
  '\\documentclass{article}',
  '\\newcommand{\\R}{\\mathbb{R}}',
  '\\begin{document}',
  '\\section{Method}',
  'The flux $\\varepsilon \\in \\R$ is \\emph{conserved}, as in \\cite{lovejoy2013}. % to check',
  '',
  '\\begin{equation}',
  '  E(k) \\propto k^{-5/3}',
  '\\end{equation}',
  '',
  'Then $x^2$ follows.',
  '\\end{document}'
].join('\n')

let t
let win
let cache

const content = () => win.locator('.text-editor .cm-content')
const line = (text) => content().locator('.cm-line', { hasText: text }).first()
const storedText = () => t.store('editor', (s) => s.currentFile.markdown)

before(async () => {
  // Opening a .tex builds it; the builds go to a throwaway cache.
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-latex-layer-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({ open: ['paper/main.tex'], files: { 'paper/main.tex': MAIN } })
  win = t.win
  await win.waitForSelector('.text-editor .cm-content .mt-math .katex')
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('a .tex file reads as rendered prose, with environments and the preamble as source', async () => {
  await t.shot('latex-layer-opened')
  assert.equal(await content().locator('.mt-h1').innerText(), 'Method')
  assert.equal(await content().locator('.mt-em').innerText(), 'conserved')
  assert.equal(await content().locator('.mt-chip').innerText(), 'lovejoy2013')
  assert.equal(await content().locator('.mt-comment').innerText(), '% to check')
  // Both formulas are rendered, the first with the document's own \R.
  assert.equal(await content().locator('.mt-math .katex').count(), 2)
  assert.equal(await line('The flux').locator('.mt-math .mathbb').count(), 1)
  // Preamble (3 lines) and the equation (3 lines) are source lines.
  assert.equal(await content().locator('.cm-line.mt-source').count(), 3 + 3 + 1)
  assert.match(await line('propto').getAttribute('class'), /mt-source/)
  assert.deepEqual(t.errors(), [])
})

test('the sidebar lists the headings', async () => {
  // The file is in a folder of the project tree, which starts closed.
  await win.locator('.navigator').getByText('paper', { exact: true }).click()
  await until(async () => /main\.tex\s+Method/.test(await win.locator('.navigator').innerText()), 'Method under main.tex in the sidebar')
  await t.shot('latex-layer-sidebar')
})

test('a formula shows its source when the caret reaches it, and renders again when it leaves', async () => {
  const then = line('Then')
  assert.equal(await then.locator('.mt-math').count(), 1)
  await then.locator('.mt-math').click()
  await until(async () => (await then.locator('.mt-math .katex').count()) === 0, 'the formula shows its source')
  assert.equal(await then.innerText(), 'Then $x^2$ follows.')
  await t.shot('latex-layer-formula-source')

  await line('The flux').click({ position: { x: 5, y: 5 } })
  await until(async () => (await then.locator('.mt-math .katex').count()) === 1, 'the formula renders again')
  assert.equal(await storedText(), MAIN, 'showing and hiding source did not change the text')
})

test('typing inside a formula edits its source, and the saved file is exactly what was typed', async () => {
  const then = line('Then')
  await then.locator('.mt-math').click()
  await until(async () => (await then.locator('.mt-math .katex').count()) === 0, 'source shown')
  // The click put the caret at one end of the formula; go to just before its closing $.
  await win.keyboard.press('End')
  for (let k = 0; k < ' follows.'.length + 1; k++) await win.keyboard.press('ArrowLeft')
  await win.keyboard.type('+y')
  const expected = MAIN.replace('$x^2$', '$x^2+y$')
  await until(async () => (await storedText()) === expected, 'the store holds the typed text')

  // Moving away renders the edited formula.
  await line('The flux').click({ position: { x: 5, y: 5 } })
  await until(async () => (await then.locator('.mt-math .katex').count()) === 1, 'the edited formula renders')
  await t.shot('latex-layer-edited')

  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-ask-file-save'))
  await until(async () => t.readFile('paper/main.tex') === expected, 'saved as typed')
  assert.deepEqual(t.errors(), [])
})
