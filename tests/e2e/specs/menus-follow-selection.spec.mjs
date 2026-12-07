// What the app shows about the selection: the ticks in the Format menu, the
// count of the selected text in the title bar, and the search that Find in
// Folder opens with.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, until } from '../harness.mjs'

let t
let win

const checked = (id) =>
  t.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).checked, id)
const fromMenu = (channel, ...args) =>
  t.app.evaluate(
    ({ BrowserWindow }, [channel, args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args),
    [channel, args]
  )

before(async () => {
  t = await startApp({ open: ['kitchen-sink.md'] })
  win = t.win
})
after(() => t?.close())

test('the Format menu ticks Strong while the caret is in bold text, and not outside it', async () => {
  await t.caretAfter('with **bo')
  await until(() => checked('strongMenuItem'), 'Strong ticked')
  await t.caretAfter('A paragraph')
  await until(async () => !(await checked('strongMenuItem')), 'Strong not ticked')
})

test('the title bar counts the selected text, and stops when nothing is selected', async () => {
  const selection = () => t.store('editor', (s) => s.currentFile.wordCount.selection)
  assert.equal(await selection(), null)
  await t.select('A paragraph with')
  await until(async () => (await selection())?.word === 3, 'three words counted')
  assert.deepEqual(await selection(), { word: 3, paragraph: 1, character: 14, all: 16 })
  await win.locator('.word-count .selection-count', { hasText: '(3)' }).waitFor()
  await t.caretAfter('A paragraph')
  await until(async () => (await selection()) === null, 'no selection counted')
  assert.equal(await win.locator('.word-count .selection-count').count(), 0)
})

test('Find in Folder opens searching for the selected words', async () => {
  await t.select('nested one')
  await fromMenu('mt::editor-edit-action', 'findInFolder')
  const input = win.locator('.side-bar-search input')
  await until(async () => (await input.inputValue()) === 'nested one', 'the search field holds the selection')
  await win.locator('.search-result-item .matches li .highlight', { hasText: 'nested one' }).first().waitFor()
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
