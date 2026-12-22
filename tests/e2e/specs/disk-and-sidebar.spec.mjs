// Files changed, made, copied and deleted around the editor: no text is lost
// without a word, and no question is asked where nothing could be.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({
    files: {
      'a.md': 'alpha\n',
      'b.md': 'beta\n',
      'long.md': Array.from({ length: 200 }, (_, i) => `Paragraph number ${i}.\n`).join('\n'),
      'copied.md': 'original\n',
      'doomed.md': 'doomed\n',
      'gone.md': 'gone\n',
      'asked.md': 'asked\n',
      'sub/copied.md': 'the other one\n'
    },
    preferences: { autoSave: false }
  })
})
after(() => t?.close())

const at = (name) => path.join(t.workspace, name)
const read = (name) => fs.readFileSync(at(name), 'utf8')
const send = (channel) =>
  t.app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send(name), channel)
const tabOf = (name) =>
  t.store('editor', (s, file) => {
    const tab = s.tabs.find((other) => other.pathname === file)
    return tab && { markdown: tab.markdown, isSaved: tab.isSaved, notices: tab.notifications.length }
  }, at(name))
const open = async (name) => {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
  }, at(name))
  await until(() => t.store('editor', (s, file) => s.currentFile.pathname === file, at(name)), `${name} open`)
  await t.win.waitForSelector('.text-editor .cm-content')
  await t.settle()
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const row = (kind, text) => t.win.locator(`.nav-row.${kind}`, { hasText: text }).first()

// Choose `id` from the context menu of a sidebar entry; the main process shows
// the menu, and the test clicks the item there.
const chooseFromContextMenu = async (rowLocator, id) => {
  await t.app.evaluate(({ Menu }) => {
    globalThis.__mtLastMenu = null
    Menu.prototype.popup = function () {
      globalThis.__mtLastMenu = this
    }
  })
  await rowLocator.click({ button: 'right' })
  await until(() => t.app.evaluate(() => Boolean(globalThis.__mtLastMenu)), 'the context menu')
  await t.app.evaluate(({ BrowserWindow }, itemId) => {
    globalThis.__mtLastMenu.items.find((each) => each.id === itemId).click(undefined, BrowserWindow.getAllWindows()[0])
  }, id)
}

test('a change made right after our own save is noticed', async () => {
  await open('a.md')
  await t.caretAtEndOf('alpha')
  await t.type(' one')
  await send('mt::editor-ask-file-save')
  await until(async () => read('a.md') === 'alpha one\n', 'saved')
  fs.writeFileSync(at('a.md'), 'written outside\n')
  await until(async () => (await tabOf('a.md')).markdown === 'written outside\n', 'the tab has the outside text')
  assert.equal((await tabOf('a.md')).isSaved, true)
})

test('a save over a change nobody has seen yet does not overwrite it', async () => {
  await t.press('Control+End')
  await t.type('mine')
  fs.writeFileSync(at('a.md'), 'theirs\n')
  await send('mt::editor-ask-file-save')
  await until(async () => (await tabOf('a.md')).notices > 0, 'the writer is told')
  assert.equal(read('a.md'), 'theirs\n')
  assert.equal((await tabOf('a.md')).isSaved, false)
  // Told, they save again: theirs is what they want.
  await send('mt::editor-ask-file-save')
  await until(async () => (await tabOf('a.md')).isSaved, 'saved the second time')
  assert.match(read('a.md'), /mine/)
})

test('a saved tab in the background reloads without asking', async () => {
  await open('b.md')
  await open('long.md')
  fs.writeFileSync(at('b.md'), 'beta from outside\n')
  await until(async () => (await tabOf('b.md')).markdown === 'beta from outside\n', 'reloaded')
  const tab = await tabOf('b.md')
  assert.deepEqual([tab.isSaved, tab.notices], [true, 0])
})

test('a reload keeps the caret in its paragraph and what can be undone', async () => {
  await t.caretAtEndOf('Paragraph number 100.')
  await t.type(' typed')
  await send('mt::editor-ask-file-save')
  await until(async () => (await tabOf('long.md')).isSaved, 'saved')
  fs.writeFileSync(at('long.md'), `A new first line.\n\n${read('long.md')}`)
  await until(async () => (await tabOf('long.md')).markdown.startsWith('A new first'), 'reloaded')
  await t.settle()
  await t.type('!')
  assert.match(await t.markdown(), /Paragraph number 100\. typed!\n/)
  const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
  await t.press(undo)
  await t.press(undo)
  const text = await t.markdown()
  assert.match(text, /^A new first line/)
  assert.match(text, /Paragraph number 100\.\n/)
})

test('a LaTeX file made in the sidebar keeps its name', async () => {
  await t.store('project', (s, dirname) => {
    s.createCache = { dirname, type: 'file' }
    s.CREATE_FILE_DIRECTORY('paper.tex')
  }, t.workspace)
  await until(() => fs.existsSync(at('paper.tex')), 'the file is made')
  assert.equal(fs.existsSync(at('paper.tex.md')), false)
})

test('a pasted copy never replaces a file of the same name', async () => {
  await chooseFromContextMenu(row('file', 'copied'), 'copyMenuItem')
  await chooseFromContextMenu(row('folder', 'sub'), 'pasteMenuItem')
  await until(() => fs.existsSync(at('sub/copied 2.md')), 'the copy has a name of its own')
  assert.equal(read('sub/copied.md'), 'the other one\n')
  assert.equal(read('sub/copied 2.md'), 'original\n')
})

test('deleting in the sidebar closes the saved tab, and keeps one with unsaved text', async () => {
  // Nothing goes to the real trash.
  await t.app.evaluate(({ ipcMain }) => {
    const { unlinkSync } = process.getBuiltinModule('node:fs')
    ipcMain.removeHandler('mt::fs-trash-item')
    ipcMain.handle('mt::fs-trash-item', (_, file) => unlinkSync(file))
  })
  await open('gone.md')
  await open('doomed.md')
  await t.caretAtEndOf('doomed')
  await t.type(' but edited')
  await chooseFromContextMenu(row('file', 'doomed'), 'deleteMenuItem')
  await until(() => !fs.existsSync(at('doomed.md')), 'deleted')
  await chooseFromContextMenu(row('file', 'gone'), 'deleteMenuItem')
  await until(() => !fs.existsSync(at('gone.md')), 'deleted')
  await until(async () => !(await tabOf('gone.md')), 'its tab closed')
  const tab = await tabOf('doomed.md')
  assert.deepEqual([tab.markdown, tab.isSaved], ['doomed but edited\n', false])
})

test('auto save does not write over a change the writer has been asked about', async () => {
  await t.store('preferences', (s) => void Object.assign(s, { autoSave: true, autoSaveDelay: 1000 }))
  await open('asked.md')
  await t.caretAtEndOf('asked')
  await t.type(' mine')
  fs.writeFileSync(at('asked.md'), 'theirs\n')
  await until(async () => (await tabOf('asked.md')).notices > 0, 'the question')
  await t.type(' and more')
  await pause(1600)
  assert.equal(read('asked.md'), 'theirs\n')
  await t.win.locator('.editor-notifications .close-icon').click()
  await until(() => read('asked.md') === 'asked mine and more\n', 'saved once the writer has chosen')
})

test('there were no renderer errors along the way', () => {
  assert.deepEqual(t.errors(), [])
})
