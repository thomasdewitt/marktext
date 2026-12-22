// The text on disk and the tab's "saved" mark agree, whatever the writer does
// while a save is under way or a file changes its name: the mark is what
// decides whether closing asks, so a wrong one loses text without a word.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({
    files: { 'draft.md': 'start\n', 'plain.md': 'start\n', 'outside.md': 'start\n' },
    preferences: { autoSave: false, autoSaveDelay: 1000 }
  })
})
after(() => t?.close())

const at = (name) => path.join(t.workspace, name)
const read = (name) => fs.readFileSync(at(name), 'utf8')
const isSaved = () => t.store('editor', (s) => s.currentFile.isSaved)
const send = (channel, ...args) =>
  t.app.evaluate(({ BrowserWindow }, [name, rest]) => BrowserWindow.getAllWindows()[0].webContents.send(name, ...rest), [channel, args])
const save = () => send('mt::editor-ask-file-save')

const open = async (name) => {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
  }, at(name))
  await until(() => t.store('editor', (s, file) => s.currentFile.pathname === file, at(name)), `${name} open`)
  await t.win.waitForSelector('.text-editor .cm-content')
  await t.settle()
}

test('typing straight through many saves ends with the whole text saved, or marked unsaved', async () => {
  await open('draft.md')
  await t.caretAtEndOf('start')
  // Each save is under way while the next characters are typed.
  let typed = 'start'
  for (let round = 0; round < 25; round++) {
    await save()
    await t.type(` ${round}`)
    typed += ` ${round}`
    // At no moment may a tab called saved hold text the file does not have.
    const { saved, markdown } = await t.store('editor', (s) => ({ saved: s.currentFile.isSaved, markdown: s.currentFile.markdown }))
    if (saved) assert.equal(read('draft.md'), markdown, `round ${round}: marked saved, but the file is behind`)
  }
  await t.settle()
  await save()
  await until(isSaved, 'the last save is done')
  assert.equal(read('draft.md'), `${typed}\n`)
})

test('renaming a file with unsaved changes keeps them, and keeps them marked', async () => {
  await open('plain.md')
  await t.caretAtEndOf('start')
  await t.type(' unsaved')
  await t.store('editor', (s) => s.RENAME('title-renamed.md'))
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'title-renamed.md'), 'the tab has the new name')
  assert.equal(await isSaved(), false)
  assert.equal(fs.existsSync(at('plain.md')), false)
  assert.equal(read('title-renamed.md'), 'start\n', 'a rename is not a save')

  await save()
  await until(isSaved, 'saved')
  assert.equal(read('title-renamed.md'), 'start unsaved\n')
  assert.equal(fs.existsSync(at('plain.md')), false, 'the save did not bring the old file back')
})

test('a file renamed to a name without an extension is saved there, not beside it', async () => {
  await t.store('editor', (s) => s.RENAME('NOTES'))
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'NOTES'), 'the tab has the new name')
  await t.caretAtEndOf('start unsaved')
  await t.type(', more')
  await save()
  await until(isSaved, 'saved')
  assert.equal(read('NOTES'), 'start unsaved, more\n')
  assert.equal(fs.existsSync(at('NOTES.md')), false)
})

test('a change from outside reaches the tab of a file renamed in the sidebar', async () => {
  await open('outside.md')
  await t.store('project', (s, src) => {
    s.renameCache = src
    s.RENAME_IN_SIDEBAR('moved.md')
  }, at('outside.md'))
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'moved.md'), 'the tab has the new name')
  // The watcher takes the file up under its new name a moment later.
  await new Promise((resolve) => setTimeout(resolve, 1500))
  fs.writeFileSync(at('moved.md'), 'written by another program\n')
  await until(() => t.store('editor', (s) => s.currentFile.markdown === 'written by another program\n'), 'the tab shows the new text')
  assert.equal(await isSaved(), true)
})

test('with auto save on, the last words typed reach the file', async () => {
  await open('draft.md')
  await t.store('editor', (s) => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('preferences').autoSave = true
    return s.currentFile.id
  })
  await t.win.keyboard.press('Control+End')
  // Typed for longer than the pause before an auto save, with gaps that let some start.
  for (let word = 0; word < 6; word++) {
    await t.type(`word${word} `)
    await new Promise((resolve) => setTimeout(resolve, word % 2 ? 1005 : 200))
  }
  const text = await t.markdown()
  await until(() => read('draft.md') === text, 'the file has every word', 5000)
  await until(isSaved, 'marked saved')
})

test('there were no renderer errors along the way', () => {
  assert.deepEqual(t.errors(), [])
})
