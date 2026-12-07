// pdf.js is a megabyte of script that only a LaTeX document needs. A session
// of Markdown alone never loads it; the first .tex brought to the front does
// (see components/preview/PreviewPane.vue), and its PDF is still drawn.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const TEX = ['\\documentclass{article}', '\\begin{document}', 'A short paper.', '\\end{document}', ''].join('\n')

let t
let cache
// pdf.js puts its library on the page's global object when its script runs.
const pdfjsLoaded = () => t.win.evaluate(() => typeof globalThis.pdfjsLib !== 'undefined')

before(async () => {
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-pdf-lazy-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({ open: ['note.md'], files: { 'note.md': '# A note\n\nSome words.\n', 'paper/main.tex': TEX } })
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('a Markdown session does not load pdf.js', async () => {
  await t.type('More words.')
  await t.settle()
  assert.equal(await pdfjsLoaded(), false)
})

test('opening a .tex loads it, and its PDF is drawn', async () => {
  await t.win.evaluate((file) => window.electron.ipcRenderer.send('mt::open-file', file, {}), path.join(t.workspace, 'paper/main.tex'))
  await until(pdfjsLoaded, 'pdf.js loaded once the .tex is in front')
  if (hasTex) await t.win.waitForSelector('[data-testid="pdf-preview"] canvas', { timeout: 60000 })
  assert.deepEqual(t.errors(), [])
})
