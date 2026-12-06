// The PDF and the source in step, in the real app: a modified click on a
// word in the editor marks that word in the PDF, and a modified click on the
// word in the PDF puts the caret back at it, to the character. The document
// is written the way Thomas writes: one paragraph per line, so SyncTeX alone
// could only name the paragraph.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const PARAGRAPHS = 14
const SENTENCES = 6
const sentence = (n, k) =>
  `Sentence ${k} of paragraph ${n} says that turbulent cascades fill the sky with structure at every scale we can measure.`
const paragraph = (n) => Array.from({ length: SENTENCES }, (_, k) => sentence(n, k + 1)).join(' ')
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Cascades}',
  ...Array.from({ length: PARAGRAPHS }, (_, i) => `${paragraph(i + 1)}\n`),
  '\\end{document}',
  ''
].join('\n')

// The place the tests click: the word "structure" in sentence 4 of paragraph 11.
const BEFORE_WORD = 'Sentence 4 of paragraph 11 says that turbulent cascades fill the sky with '
const WORD = 'structure'
const WORD_OFFSET = MAIN.indexOf(BEFORE_WORD) + BEFORE_WORD.length

let t
let win
let cache

const tab = () => t.store('editor', (s) => ({ filename: s.currentFile.filename, latex: s.currentFile.latex }))
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
// A click with Cmd (macOS) or Ctrl held.
const modClick = async (x, y) => {
  await win.keyboard.down(MOD)
  await win.mouse.click(x, y)
  await win.keyboard.up(MOD)
}

// Where in the window a character of the document is drawn: the middle of
// the character at `offset` (it is scrolled into view first).
const pointOfOffset = (offset) =>
  win.evaluate(async (offset) => {
    const view = document.querySelector('.text-editor .cm-content').cmTile.root.view
    view.dispatch({ effects: view.constructor.scrollIntoView(offset, { y: 'center' }) })
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const from = view.coordsAtPos(offset, 1)
    const to = view.coordsAtPos(offset + 1, -1)
    return { x: (from.left + to.right) / 2, y: (from.top + from.bottom) / 2 }
  }, offset)

// The caret's offset in the document.
const caretOffset = () =>
  win.evaluate(() => document.querySelector('.text-editor .cm-content').cmTile.root.view.state.selection.main.head)

before(async () => {
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-latex-sync-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({ open: ['paper/main.tex'], files: { 'paper/main.tex': MAIN }, size: { width: 1400, height: 900 } })
  win = t.win
  await win.waitForSelector('.text-editor .cm-content')
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('the PDF of a .tex is drawn beside the editor once it is built', { skip: !hasTex }, async () => {
  await until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex.pdf
  }, 'the build', 60000)
  await win.waitForSelector('[data-testid="pdf-preview"] canvas')
  assert.equal(await win.locator('[data-testid="toggle-preview"]').count(), 1, 'the title bar offers the preview')
})

test('a modified click on a word in the editor marks that word in the PDF', { skip: !hasTex }, async () => {
  const point = await pointOfOffset(WORD_OFFSET + 3)
  await modClick(point.x, point.y)
  const mark = win.locator('.mt-pdf-mark:not(.mt-pdf-mark-line)')
  await mark.waitFor()
  assert.equal(await mark.locator('.mt-pdf-caret').count(), 1, 'with the character boundary shown')
  const inView = await mark.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const pane = el.closest('[data-testid="pdf-preview"]').getBoundingClientRect()
    return r.top >= pane.top && r.bottom <= pane.bottom
  })
  assert.ok(inView, 'the PDF scrolled to the word')
  // The click moved nothing in the editor.
  assert.notEqual(await caretOffset(), WORD_OFFSET + 3)
})

test('a modified click on that word in the PDF puts the caret on the same character', { skip: !hasTex }, async () => {
  // The mark covers the word; its caret bar is at the boundary asked for,
  // three letters in. Click just right of it.
  const bar = await win.locator('.mt-pdf-mark .mt-pdf-caret').boundingBox()
  const mark = await win.locator('.mt-pdf-mark').boundingBox()
  await win.keyboard.press('ControlOrMeta+Home')
  await modClick(bar.x + 1, mark.y + mark.height / 2)
  await until(async () => Math.abs((await caretOffset()) - (WORD_OFFSET + 3)) <= 1, 'the caret three letters into the word')
  const here = await caretOffset()
  assert.ok(here >= WORD_OFFSET && here <= WORD_OFFSET + WORD.length, `caret ${here} inside the word at ${WORD_OFFSET}`)
  assert.equal(await win.locator('.text-editor .mt-flash').innerText(), WORD, 'and the word is tinted')
  assert.deepEqual(t.errors(), [])
})

// --- The same, with the PDF in a window of its own -----------------------------

const previewPage = () => t.app.windows().find((p) => p.url().includes('type=preview'))

test('the PDF moves to its own window, and both directions still work there', { skip: !hasTex }, async () => {
  await win.locator('[data-testid="preview-detach"]').click()
  await until(() => !!previewPage(), 'a preview window')
  // The headless display has no screen size for the app to fit a new window to.
  await t.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('type=preview')).setSize(700, 900)
  })
  const pdf = previewPage()
  await pdf.waitForSelector('[data-testid="pdf-preview"] canvas')
  assert.equal(await win.locator('[data-testid="pdf-preview"]').count(), 0, 'no PDF left beside the editor')

  // Editor to PDF: another word, in paragraph 3.
  const before = 'Sentence 2 of paragraph 3 says that turbulent cascades fill the sky with '
  const offset = MAIN.indexOf(before) + before.length
  const point = await pointOfOffset(offset + 2)
  await modClick(point.x, point.y)
  await pdf.locator('.mt-pdf-mark:not(.mt-pdf-mark-line) .mt-pdf-caret').waitFor()

  // PDF to editor: click the marked word in the window.
  const bar = await pdf.locator('.mt-pdf-mark .mt-pdf-caret').boundingBox()
  const mark = await pdf.locator('.mt-pdf-mark').boundingBox()
  await win.keyboard.press('ControlOrMeta+Home')
  await pdf.keyboard.down(MOD)
  await pdf.mouse.click(bar.x + 1, mark.y + mark.height / 2)
  await pdf.keyboard.up(MOD)
  await until(async () => Math.abs((await caretOffset()) - (offset + 2)) <= 1, 'the caret two letters into the word')

  await pdf.locator('[data-testid="preview-dock"]').click()
  await win.waitForSelector('[data-testid="pdf-preview"] canvas')
  assert.deepEqual(t.errors(), [])
})
