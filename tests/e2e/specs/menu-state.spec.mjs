// The menu bar is built anew whenever the list of recent files changes, that
// is, whenever a file is opened. Its ticks have to come through that. And the
// window's name follows the file and the folder.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({ files: { 'a.md': 'plain **bold** plain\n', 'crlf.md': 'one\r\ntwo\r\n', 'c.md': 'c\n' } })
})
after(() => t?.close())

const open = async (name) => {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
  }, path.join(t.workspace, name))
  await until(() => t.store('editor', (s, file) => s.currentFile.filename === file, name), `${name} open`)
  await t.settle()
}
const ticked = (id) => t.app.evaluate(({ Menu }, item) => Menu.getApplicationMenu().getMenuItemById(item).checked, id)
const rebuild = () => t.app.evaluate(({ ipcMain }, file) => void ipcMain.emit('menu-add-recently-used', file), path.join(t.workspace, 'c.md'))

test('Always on Top keeps its tick when a file is opened', async () => {
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows()
    Menu.getApplicationMenu().getMenuItemById('alwaysOnTopMenuItem').click(undefined, win, win.webContents)
  })
  await until(() => ticked('alwaysOnTopMenuItem'), 'ticked')
  await open('a.md')
  assert.equal(await ticked('alwaysOnTopMenuItem'), true)
})

test('so do the format at the caret and the line ending of the file in front', async () => {
  await t.caretAfter('**bo')
  await until(() => ticked('strongMenuItem'), 'Bold ticked')
  await rebuild()
  assert.equal(await ticked('strongMenuItem'), true)

  await open('crlf.md')
  await until(() => ticked('crlfLineEndingMenuEntry'), 'CRLF ticked')
  await t.app.evaluate(({ ipcMain }) => void ipcMain.emit('menu-clear-recently-used'))
  assert.equal(await ticked('crlfLineEndingMenuEntry'), true)
  assert.equal(await ticked('lfLineEndingMenuEntry'), false)
})

test('the window is named after the file and the folder, also with no file open', async () => {
  const title = () => t.win.title()
  const folder = path.basename(t.workspace)
  await until(async () => (await title()) === `crlf.md - ${folder}`, 'file and folder')
  await t.store('editor', (s) => void s.CLOSE_TABS(s.tabs.map((tab) => tab.id)))
  await until(async () => (await title()) === folder, 'the folder')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
