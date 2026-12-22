// Getting around a LaTeX document in the new editor: the find bar, the
// headings in the sidebar, and a build error in a file that is not open.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Clouds}',
  'Clouds have edges, and clouds have sizes.',
  '',
  '\\section{Turbulence}',
  'Cascades all the way down. More clouds here.',
  '\\input{sections/two}',
  '\\end{document}',
  ''
].join('\n')
const TWO = 'A second file.\n\nIt has an \\oops in it.\n'

let t
let win
let cache

const content = () => win.locator('.text-editor .cm-content')
const tab = () => t.store('editor', (s) => ({ filename: s.currentFile.filename, text: s.currentFile.markdown, latex: s.currentFile.latex }))
const fromMenu = (channel, ...args) =>
  t.app.evaluate(({ BrowserWindow }, { channel, args }) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args), { channel, args })
// The line the caret is on, as the editor draws it.
const caretLine = () =>
  win.evaluate(() => {
    const selection = document.getSelection()
    const node = selection.anchorNode
    const line = node && (node.nodeType === 3 ? node.parentElement : node).closest('.cm-line')
    return line ? line.textContent : null
  })

before(async () => {
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-latex-nav-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({ open: ['paper/main.tex'], files: { 'paper/main.tex': MAIN, 'paper/sections/two.tex': TWO } })
  win = t.win
  await win.waitForSelector('.text-editor .cm-content .mt-h1')
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('the find bar counts the matches, steps through them and replaces', async () => {
  await content().click()
  await win.keyboard.press('ControlOrMeta+Home')
  await fromMenu('mt::editor-edit-action', 'find')
  const input = win.locator('.search-bar .search input')
  await input.waitFor({ state: 'visible' })
  await input.fill('clouds')
  const count = win.locator('.search-bar .search-result')
  await until(async () => /1\s*\/\s*4/.test(await count.innerText()), 'four matches, the first selected')
  assert.equal(await content().locator('.cm-searchMatch').count(), 4)
  assert.equal(await content().locator('.cm-searchMatch-selected').innerText(), 'Clouds')

  await input.press('Enter')
  await until(async () => /2\s*\/\s*4/.test(await count.innerText()), 'the second match')
  await fromMenu('mt::editor-edit-action', 'findPrev')
  await until(async () => /1\s*\/\s*4/.test(await count.innerText()), 'back to the first')

  await fromMenu('mt::editor-edit-action', 'replace')
  const replacement = win.locator('.search-bar .replace input')
  await replacement.waitFor({ state: 'visible' })
  await replacement.fill('Fog')
  await win.locator('.search-bar .replace .button:not(.right)').click() // replace this one
  await until(async () => (await tab()).text.includes('\\section{Fog}'), 'the selected match was replaced')
  assert.equal((await tab()).text, MAIN.replace('\\section{Clouds}', '\\section{Fog}'))

  await win.locator('.search-bar .close-search').click()
  await until(async () => (await content().locator('.cm-searchMatch').count()) === 0, 'the marks go with the bar')
  await win.keyboard.press('ControlOrMeta+z')
  await until(async () => (await tab()).text === MAIN, 'undo takes the replacement back')
})

test('a heading in the sidebar puts the caret on its line', async () => {
  // The file is in a folder of the project tree, which starts closed.
  await win.locator('.navigator').getByText('paper', { exact: true }).click()
  const heading = (title) => win.locator('.nav-row.heading', { hasText: title })
  await heading('Turbulence').waitFor()
  await heading('Turbulence').click()
  await until(async () => /Turbulence/.test((await caretLine()) || ''), 'the caret on the heading')
  await until(async () => /in-view/.test(await heading('Turbulence').getAttribute('class')), 'that heading marked in the sidebar')
  // The mark follows the caret.
  await content().locator('.cm-line', { hasText: 'have edges' }).click()
  await until(async () => /in-view/.test(await heading('Clouds').getAttribute('class')), 'the first heading marked')
})

test('an error in a file that is not open opens that file at the line', { skip: !hasTex }, async () => {
  const badge = win.locator('[data-testid="latex-errors"]')
  await badge.waitFor({ timeout: 60000 })
  assert.match(await badge.getAttribute('title'), /Line 3: Undefined control sequence/)
  await badge.click()
  await until(async () => (await tab()).filename === 'two.tex', 'the file with the error is in front')
  await win.locator('.text-editor .cm-line.mt-flash').waitFor()
  assert.match(await win.locator('.text-editor .cm-line.mt-flash').innerText(), /\\oops/)
  assert.deepEqual(t.errors(), [])
})
