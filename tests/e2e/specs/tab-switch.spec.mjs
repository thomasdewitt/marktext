// Cases found in a review of textEditor.vue's per-tab documents: what one tab
// leaves behind when another is brought to the front. Each test states what
// should happen; the ones that fail are bugs still open.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const NOTE = '# One\n\nA paragraph with **bold** words.\n\n## Two\n\nMore.\n'
const OTHER = '# Other\n\nPlain words only.\n'
// An error on line 4, for the title bar's error button to jump to.
const PAPER = '\\documentclass{article}\n\\begin{document}\nHello.\n\\oops\n\\end{document}\n'

let t
let win
let cache

const front = (name) =>
  t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.filename === name)), name)
const inFront = async (name) => {
  await until(() => t.store('editor', (s, name) => s.currentFile.filename === name, name), `${name} in front`)
  await t.settle()
}
const checked = (id) => t.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).checked, id)
const fromMenu = (channel, ...args) =>
  t.app.evaluate(
    ({ BrowserWindow }, [channel, args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args),
    [channel, args]
  )

before(async () => {
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-tab-switch-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startApp({
    open: ['note.md', 'other.md', 'paper.tex'],
    files: { 'note.md': NOTE, 'other.md': OTHER, 'paper.tex': PAPER }
  })
  win = t.win
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

test('a note left right after typing keeps its headings in the sidebar', async () => {
  await front('note.md')
  await inFront('note.md')
  await t.caretAtEndOf('# One')
  // Within the editor's pause before it reads the headings again.
  await t.type('!')
  await front('paper.tex')
  await inFront('paper.tex')
  const headings = await t.store('editor', (s) => s.tabs.find((tab) => tab.filename === 'note.md').tocList.map((h) => h.content))
  assert.deepEqual(headings, ['One!', 'Two'])
})

test('the Format menu ticks follow the tab brought to the front', async () => {
  await front('note.md')
  await inFront('note.md')
  await t.caretAfter('**bo')
  await until(() => checked('strongMenuItem'), 'Strong ticked in the note')
  await front('other.md')
  await inFront('other.md')
  // Nothing in other.md is bold, wherever its caret is.
  await until(async () => !(await checked('strongMenuItem')), 'Strong not ticked once other.md is in front', 3000)
})

test('undo after the file was changed on disk does not bring the old text back', async () => {
  await front('other.md')
  await inFront('other.md')
  fs.writeFileSync(path.join(t.workspace, 'other.md'), '# Other\n\nChanged by another program.\n')
  await until(async () => (await t.markdown()).includes('another program'), 'the tab reloaded')
  await fromMenu('mt::editor-edit-action', 'undo')
  await t.settle()
  assert.equal(await t.markdown(), '# Other\n\nChanged by another program.\n')
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true)
})

test('the tint of a jump does not stay on a tab left during it', { skip: !hasTex }, async () => {
  await front('paper.tex')
  await inFront('paper.tex')
  const button = win.locator('[data-testid="latex-errors"]')
  await button.waitFor({ timeout: 60000 })
  await button.click()
  await win.locator('.text-editor .mt-flash').first().waitFor()
  // Away before the tint fades (1.4 s), and back once it should have.
  await front('note.md')
  await inFront('note.md')
  await new Promise((resolve) => setTimeout(resolve, 2000))
  await front('paper.tex')
  await inFront('paper.tex')
  assert.equal(await win.locator('.text-editor .mt-flash').count(), 0)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
