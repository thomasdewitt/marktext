// The PDF follows the writing: a moment after an edit the unsaved text is
// compiled and the PDF beside the editor is the new one, while the `.tex` on
// disk, and the PDF beside it, stay as last saved. Half a command does not
// take the page away, and the PDF and the source stay in step while the
// editor is ahead of the build on show.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex =
  spawnSync('latexmk', ['-v']).status === 0 &&
  spawnSync('pdflatex', ['-version']).status === 0 &&
  spawnSync('pdftotext', ['-v']).status === 0

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Cascades}',
  'The first paragraph says that turbulent cascades fill the sky with structure at every scale.',
  '',
  '\\input{sections/two}',
  '',
  'The last paragraph says that clouds are where the cascade becomes visible to the eye.',
  '\\end{document}',
  ''
].join('\n')
const TWO = 'The second paragraph lives in a file of its own.\n'

let t
let win
let cache

const tab = () => t.store('editor', (s) => JSON.parse(JSON.stringify(s.currentFile)))
const fromMenu = (channel, ...args) =>
  t.app.evaluate(
    ({ BrowserWindow }, [channel, args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args),
    [channel, args]
  )
// The build record once a build newer than `revision` is on show.
const shownAfter = (revision) =>
  until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex.revision > revision && latex
  }, `a PDF after revision ${revision}`, 60000)
// The build record once no build is running or about to (the typing pause has passed).
const buildsDone = async () => {
  await new Promise((resolve) => setTimeout(resolve, 700))
  return until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex
  }, 'the builds to finish', 60000)
}
const pdfText = (pdf) => spawnSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }).stdout.replace(/\s+/g, ' ')
const onDisk = (relative) => fs.readFileSync(path.join(t.workspace, relative), 'utf8')

const view = 'document.querySelector(".text-editor .cm-content").cmTile.root.view'
// Put the caret at an offset of the document and type there.
const typeAt = async (offset, text) => {
  await win.evaluate(`(() => { const v = ${view}; v.dispatch({ selection: { anchor: ${offset} } }); v.focus() })()`)
  await win.keyboard.type(text)
}
const editorText = () => win.evaluate(`${view}.state.doc.toString()`)
const caretOffset = () => win.evaluate(`${view}.state.selection.main.head`)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const modClick = async (x, y) => {
  await win.keyboard.down(MOD)
  await win.mouse.click(x, y)
  await win.keyboard.up(MOD)
}
const pointOfOffset = (offset) =>
  win.evaluate(async (offset) => {
    const view = document.querySelector('.text-editor .cm-content').cmTile.root.view
    const from = view.coordsAtPos(offset, 1)
    const to = view.coordsAtPos(offset + 1, -1)
    return { x: (from.left + to.right) / 2, y: (from.top + from.bottom) / 2 }
  }, offset)

before(async () => {
  if (!hasTex) return
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-latex-live-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({
    open: ['paper/main.tex'],
    files: { 'paper/main.tex': MAIN, 'paper/sections/two.tex': TWO },
    preferences: { autoSave: false },
    size: { width: 1400, height: 900 }
  })
  win = t.win
  await win.waitForSelector('.text-editor .cm-content')
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('typing changes the PDF beside the editor, and nothing on disk', { skip: !hasTex }, async () => {
  const opened = await shownAfter(0)
  assert.equal(opened.ok, true)
  const productBefore = fs.readFileSync(path.join(t.workspace, 'paper/main.pdf'))

  const at = MAIN.indexOf('turbulent cascades')
  await typeAt(at, 'wonderfully ')
  const typed = await shownAfter(opened.revision)

  assert.equal(typed.ok, true)
  assert.match(pdfText(typed.pdf), /says that wonderfully turbulent cascades/)
  await win.waitForSelector('[data-testid="pdf-preview"] canvas')
  // Not saved: the tab says so, and the folder is as it was.
  assert.equal((await tab()).isSaved, false)
  assert.equal(onDisk('paper/main.tex'), MAIN)
  assert.ok(fs.readFileSync(path.join(t.workspace, 'paper/main.pdf')).equals(productBefore), 'the PDF beside the .tex is the saved one')
  assert.deepEqual(fs.readdirSync(path.join(t.workspace, 'paper')).sort(), ['main.pdf', 'main.tex', 'sections'])
  assert.deepEqual(t.errors(), [])
})

test('half a command shows as an error and leaves the page on show', { skip: !hasTex }, async () => {
  const before = await buildsDone()
  // Two new lines above everything else in the body, the second a command that does not exist.
  const at = MAIN.indexOf('The first paragraph')
  await typeAt(at, 'A new opening line.\n\n\\oops\n\n')
  const held = await until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex.errors.length > 0 && latex
  }, 'the error', 60000)

  assert.equal(held.errors[0].message, 'Undefined control sequence.')
  assert.equal(held.errors[0].file, path.join(t.workspace, 'paper/main.tex'), 'the error is in the document, not in the copy that was compiled')
  assert.equal(held.errors[0].line, 6)
  assert.equal(held.revision, before.revision, 'the PDF on show is the one from before')
  assert.doesNotMatch(pdfText(held.pdf), /A new opening line/)
  await win.locator('[data-testid="latex-errors"]').waitFor()
})

test('the PDF and the source stay in step while the editor is ahead of the page', { skip: !hasTex }, async () => {
  // The page on show was built four lines ago. Editor to PDF: the word
  // "visible" in the last paragraph.
  const text = await editorText()
  const offset = text.indexOf('visible to the eye')
  const point = await pointOfOffset(offset + 3)
  await modClick(point.x, point.y)
  const mark = win.locator('.mt-pdf-mark:not(.mt-pdf-mark-line)')
  await mark.waitFor()

  // And back: a click on the marked word in the PDF finds it in the editor.
  const bar = await win.locator('.mt-pdf-mark .mt-pdf-caret').boundingBox()
  const box = await win.locator('.mt-pdf-mark').boundingBox()
  await win.keyboard.press('ControlOrMeta+Home')
  await modClick(bar.x + 1, box.y + box.height / 2)
  await until(async () => Math.abs((await caretOffset()) - (offset + 3)) <= 1, 'the caret three letters into "visible"')
})

test('the command finished, the page follows again', { skip: !hasTex }, async () => {
  const held = (await tab()).latex
  // The command that does not exist becomes a sentence.
  await win.evaluate(`(() => { const v = ${view}; const at = v.state.doc.toString().indexOf('\\\\oops'); v.dispatch({ changes: { from: at, to: at + 5, insert: 'A second new line.' } }) })()`)
  const fixed = await shownAfter(held.revision)
  assert.deepEqual(fixed.errors, [])
  assert.match(pdfText(fixed.pdf), /A new opening line\. A second new line\./)
  await win.locator('[data-testid="latex-errors"]').waitFor({ state: 'detached' })
})

test('an unsaved file the document inputs is compiled too', { skip: !hasTex }, async () => {
  await win.evaluate((file) => window.electron.ipcRenderer.send('mt::open-file', file, {}), path.join(t.workspace, 'paper/sections/two.tex'))
  await until(async () => (await tab()).filename === 'two.tex', 'the section file in front')
  const opened = await buildsDone()
  await typeAt(0, 'Unsaved words. ')
  const typed = await shownAfter(opened.revision)
  assert.match(pdfText(typed.pdf), /Unsaved words\. The second paragraph lives in a file of its own\./)
  assert.equal(onDisk('paper/sections/two.tex'), TWO)
})

test('a save puts the same PDF beside the .tex', { skip: !hasTex }, async () => {
  await fromMenu('mt::editor-ask-file-save')
  await until(async () => (await tab()).isSaved, 'the section saved')
  await buildsDone()
  // main.tex is still unsaved, so the PDF beside it is still the old one.
  assert.doesNotMatch(pdfText(path.join(t.workspace, 'paper/main.pdf')), /Unsaved words/)

  await win.locator('.editor-tabs .tabs-container li', { hasText: 'main.tex' }).click()
  await until(async () => (await tab()).filename === 'main.tex', 'the root in front')
  await fromMenu('mt::editor-ask-file-save')
  await until(async () => (await tab()).isSaved, 'the root saved')
  await until(
    () => /A new opening line\. A second new line\./.test(pdfText(path.join(t.workspace, 'paper/main.pdf'))),
    'the PDF beside the .tex to be the saved document',
    60000
  )
  assert.match(pdfText(path.join(t.workspace, 'paper/main.pdf')), /Unsaved words\. The second paragraph/)
  assert.match(onDisk('paper/main.tex'), /A new opening line\./)
  assert.deepEqual(fs.readdirSync(path.join(t.workspace, 'paper')).sort(), ['main.pdf', 'main.tex', 'sections'])
  assert.deepEqual(t.errors(), [])
})
