// A .tex file in the app: it opens in the new editor (not Muya), is saved
// exactly as typed, and is built with its build files away from its folder.
// Needs TeX; skipped on a machine without latexmk.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

const hasTex = spawnSync('latexmk', ['-v']).status === 0

// Text that Markdown would change if it ever got hold of it: a table-like
// row, list-like lines, trailing spaces, three blank lines, no final newline.
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{One}',
  'Clouds  have * edges * and | pipes |.   ',
  '',
  '',
  '',
  '- not a list',
  '1. not a list either',
  '\\end{document}'
].join('\n')

const NOTE = '# A note\n\nSome text.\n'

let t
let win
let cache

const tab = () => t.store('editor', (s) => JSON.parse(JSON.stringify(s.currentFile)))
const fromMenu = (channel, ...args) =>
  t.app.evaluate(
    ({ BrowserWindow }, [channel, args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args),
    [channel, args]
  )
const built = (revision) =>
  until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex.revision >= revision && latex
  }, `build ${revision}`, 60000)
const paperFiles = () => fs.readdirSync(path.join(t.workspace, 'paper')).sort()

before(async () => {
  if (!hasTex) return
  // The app's builds go to a throwaway cache, not the real one.
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-latex-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({ open: ['paper/main.tex'], files: { 'paper/main.tex': MAIN, 'paper/note.md': NOTE } })
  win = t.win
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('a .tex file opens in the new editor with its text untouched', { skip: !hasTex }, async () => {
  await win.waitForSelector('.text-editor .cm-content')
  assert.equal(await win.locator('#ag-editor-id').count(), 0, 'Muya is not mounted')
  const file = await tab()
  assert.equal(file.markdown, MAIN)
  assert.equal(file.isSaved, true)
  assert.match(await win.locator('.text-editor .cm-content').innerText(), /Clouds {2}have \* edges \*/)
})

test('opening it builds it, and only the PDF lands in its folder', { skip: !hasTex }, async () => {
  const latex = await built(1)
  assert.deepEqual(latex.errors, [])
  assert.equal(latex.ok, true)
  assert.ok(latex.pdf.startsWith(cache), 'the PDF shown is in the build folder')
  assert.deepEqual(paperFiles(), ['main.pdf', 'main.tex', 'note.md'])
})

test('typing marks the tab unsaved, and a save writes exactly what was typed', { skip: !hasTex }, async () => {
  await win.locator('.text-editor .cm-content').click()
  await win.keyboard.press('ControlOrMeta+Home')
  await win.keyboard.press('End')
  await win.keyboard.type(' % typed')
  const expected = MAIN.replace('\\documentclass{article}', '\\documentclass{article} % typed')
  await until(async () => (await tab()).markdown === expected, 'the store holds the typed text')
  assert.equal((await tab()).isSaved, false)

  await fromMenu('mt::editor-ask-file-save')
  await until(async () => (await tab()).isSaved, 'saved')
  assert.equal(t.readFile('paper/main.tex'), expected)
  // The save built it again; the new PDF is another revision.
  const latex = await built(2)
  assert.equal(latex.ok, true)
  assert.deepEqual(paperFiles(), ['main.pdf', 'main.tex', 'note.md'])
})

test('a visit to a Markdown tab and back keeps the text and its undo history', { skip: !hasTex }, async () => {
  const before = (await tab()).markdown
  // Open the note through the app's own "open file" route.
  await t.app.evaluate(({ BrowserWindow, ipcMain }, pathname) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, pathname)
  }, path.join(t.workspace, 'paper/note.md'))
  await until(async () => (await tab()).filename === 'note.md', 'the note in front')
  const note = (await tab()).markdown
  await until(() => t.view((view, note) => view.state.doc.toString() === note, note), 'the editor shows the note')

  await t.store('editor', (s) => s.UPDATE_CURRENT_FILE(s.tabs.find((f) => f.filename === 'main.tex')))
  await until(() => t.view((view, text) => view.state.doc.toString() === text, before), 'the editor shows the document again')
  assert.equal((await tab()).markdown, before)

  // Undo takes back the typing from before the visit.
  await win.locator('.text-editor .cm-content').click()
  await win.keyboard.press('ControlOrMeta+z')
  await until(async () => (await tab()).markdown === MAIN, 'undo restored the original text')
  // Edit > Redo and Edit > Undo (what their menu items send) act on this editor too.
  await fromMenu('mt::editor-edit-action', 'redo')
  await until(async () => (await tab()).markdown === before, 'redo from the menu')
  await fromMenu('mt::editor-edit-action', 'undo')
  await until(async () => (await tab()).markdown === MAIN, 'undo from the menu')
})

test('a build error is reported with its file and line, and the good PDF stays', { skip: !hasTex }, async () => {
  const good = fs.readFileSync(path.join(t.workspace, 'paper/main.pdf'))
  const revision = (await tab()).latex.revision
  await win.locator('.text-editor .cm-content').click()
  await win.keyboard.press('ControlOrMeta+Home')
  await win.keyboard.press('ArrowDown')
  await win.keyboard.press('End')
  await win.keyboard.type('\\oops')
  await fromMenu('mt::editor-ask-file-save')
  const latex = await until(async () => {
    const { latex } = await tab()
    return latex && !latex.building && latex.revision > revision && latex
  }, 'the failing build', 60000)
  assert.equal(latex.ok, false)
  assert.equal(latex.errors[0].line, 2)
  assert.equal(latex.errors[0].file, path.join(t.workspace, 'paper/main.tex'))
  assert.match(latex.errors[0].message, /Undefined control sequence/)
  assert.ok(fs.readFileSync(path.join(t.workspace, 'paper/main.pdf')).equals(good))
  assert.deepEqual(paperFiles(), ['main.pdf', 'main.tex', 'note.md'])
})

test('the error count in the title bar jumps to the line of the first error', { skip: !hasTex }, async () => {
  const badge = win.locator('[data-testid="latex-errors"]')
  assert.equal((await badge.innerText()).trim(), '1')
  assert.match(await badge.getAttribute('title'), /Line 2: Undefined control sequence/)
  await win.keyboard.press('ControlOrMeta+End')
  await badge.click()
  await win.locator('.text-editor .cm-line.mt-flash').waitFor()
  assert.match(await win.locator('.text-editor .cm-line.mt-flash').innerText(), /\\oops/)
  // Typing lands there.
  await win.keyboard.type('%')
  await until(async () => (await tab()).markdown.split('\n')[1].startsWith('%'), 'typed at the start of line 2')
})

test('source code mode shows a .tex as plain source, in the same editor', { skip: !hasTex }, async () => {
  const button = win.locator('[data-testid="toggle-source-code"]')
  await button.click()
  await win.locator('.text-editor.plain').waitFor()
  assert.equal(await win.locator('.source-code').count(), 0, 'not the Markdown source editor')
  await button.click()
})

test('no renderer errors', { skip: !hasTex }, () => {
  assert.deepEqual(t.errors(), [])
})
