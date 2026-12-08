// A new document can start from a template bundled with the app instead of
// empty: File > New from Template, or a right-click on the tab bar's "+". The
// save dialog then offers only the template's format, and the file gets the
// template's extension whatever is typed.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startApp, until } from '../harness.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const template = fs.readFileSync(path.join(here, '../../../static/templates/referee-report.tex'), 'utf8')

let t
let win

before(async () => {
  t = await startApp({ files: { 'notes.md': 'Some words.\n', 'kept.tex': 'Already written.\n' }, open: ['notes.md'] })
  win = t.win
})
after(() => t?.close())

// The save dialog answers `filePath` (it cannot be driven from here); the
// options it was opened with are kept in `global.__saveDialogOptions`.
const dialogAnswers = (filePath) =>
  t.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async (win, options) => {
      global.__saveDialogOptions = options
      return { canceled: false, filePath }
    }
  }, filePath)
const dialogOptions = () => t.app.evaluate(() => global.__saveDialogOptions)

const currentPath = () => t.store('editor', (s) => s.currentFile.pathname)

// Click the application menu item labelled `label`, as the user would.
const clickMenu = (label) =>
  t.app.evaluate(({ BrowserWindow, Menu }, label) => {
    const find = (items) => {
      for (const item of items) {
        if (item.label === label) return item
        const inner = item.submenu && find(item.submenu.items)
        if (inner) return inner
      }
      return null
    }
    const window = BrowserWindow.getAllWindows()[0]
    find(Menu.getApplicationMenu().items).click({}, window, window.webContents)
  }, label)

test('File > New from Template > Referee Report makes a .tex holding the template', async () => {
  const typed = path.join(t.workspace, 'reviews', 'my review.md')
  const made = path.join(t.workspace, 'reviews', 'my review.tex')
  await dialogAnswers(typed)
  await clickMenu('Referee Report…')
  await until(async () => (await currentPath()) === made, 'the new file is the tab in front')
  assert.equal(fs.readFileSync(made, 'utf8'), template)
  assert.equal(fs.existsSync(typed), false)

  const options = await dialogOptions()
  assert.deepEqual(options.filters, [{ name: 'LaTeX', extensions: ['tex'] }])
  assert.equal(path.basename(options.defaultPath), 'Referee report.tex')
  assert.equal(path.dirname(options.defaultPath), t.workspace)
})

test('a right-click on the tab bar "+" offers the templates', async () => {
  const made = path.join(t.workspace, 'second.tex')
  await dialogAnswers(made)
  // The menu is native and cannot be clicked from here: its popup picks the first item.
  await t.app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      global.__poppedLabels = this.items.map((item) => item.label)
      this.items[0].click()
    }
  })
  await win.locator('[data-testid="new-document"]').click({ button: 'right' })
  await until(async () => (await currentPath()) === made, 'the new file is the tab in front')
  assert.deepEqual(await t.app.evaluate(() => global.__poppedLabels), ['Referee Report…'])
  assert.equal(fs.readFileSync(made, 'utf8'), template)
})

test('a file that is already there is opened as it is, not overwritten by the template', async () => {
  const kept = path.join(t.workspace, 'kept.tex')
  await dialogAnswers(kept)
  await clickMenu('Referee Report…')
  await until(async () => (await currentPath()) === kept, 'the file is the tab in front')
  assert.equal(fs.readFileSync(kept, 'utf8'), 'Already written.\n')
})

test('a plain click on "+" still offers Markdown and LaTeX and makes an empty file', async () => {
  const made = path.join(t.workspace, 'plain.md')
  await dialogAnswers(made)
  await win.locator('[data-testid="new-document"]').click()
  await until(async () => (await currentPath()) === made, 'the new file is the tab in front')
  assert.equal(fs.readFileSync(made, 'utf8'), '')
  assert.deepEqual((await dialogOptions()).filters.map((filter) => filter.name), ['Markdown', 'LaTeX'])
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
