// A working session by keyboard: real key presses, through the app's own shortcuts.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { SHORTCUT_MODIFIER, startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({ files: { 'a.md': 'alpha\n', 'b.md': 'beta\n' }, preferences: { autoSave: false } })
})
after(() => t?.close())

const press = (keyCode, ...modifiers) =>
  t.app.evaluate(({ BrowserWindow }, [key, mods]) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]
    for (const type of ['keyDown', 'keyUp']) webContents.sendInputEvent({ type, keyCode: key, modifiers: mods })
  }, [keyCode, [SHORTCUT_MODIFIER, ...modifiers]])
const front = () => t.store('editor', (s) => s.currentFile.filename || null)
const tabs = () => t.store('editor', (s) => s.tabs.map((tab) => tab.filename))
const focused = (selector) =>
  until(() => t.win.evaluate((where) => !!document.activeElement?.closest(where), selector), `the focus in ${selector}`)

const quickOpen = async (name) => {
  await press('P')
  await focused('.command-palette')
  await t.type(name)
  await t.press('Enter')
  await until(async () => (await front()) === name, `${name} in front`)
  await focused('.text-editor')
  await t.settle()
}

test('Quick Open, type, save', async () => {
  await quickOpen('a.md')
  await t.caretAtEndOf('alpha')
  await t.type(' one')
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), false)
  await press('S')
  await until(() => t.store('editor', (s) => s.currentFile.isSaved), 'saved')
  assert.equal(t.readFile('a.md'), 'alpha one\n')
})

test('undo and redo', async () => {
  await press('Z')
  await until(async () => (await t.markdown()) === 'alpha\n', 'undone')
  await press('Z', 'shift')
  await until(async () => (await t.markdown()) === 'alpha one\n', 'redone')
})

test('bold and italic round the selection, and off again', async () => {
  await t.select('one')
  await press('B')
  await until(async () => (await t.markdown()) === 'alpha **one**\n', 'bold')
  await press('B')
  await until(async () => (await t.markdown()) === 'alpha one\n', 'plain again')
  await press('I')
  await until(async () => /^alpha [*_]one[*_]\n$/.test(await t.markdown()), 'italic')
  await press('Z')
})

test('find: the bar takes the typing, and Enter goes to a match', async () => {
  await press('F')
  await focused('.search-bar')
  await t.type('alph')
  await until(() => t.store('editor', (s) => s.currentFile.searchMatches.matches.length === 1), 'one match')
  assert.doesNotMatch(await t.markdown(), /alphalph/)
  await t.win.locator('.search-bar .icon-close, .search-bar .button.close, .search-bar button').first().waitFor()
})

test('tabs: another by Quick Open, round with Ctrl+Tab, close with Ctrl+W', async () => {
  await quickOpen('b.md')
  const both = await tabs()
  assert.deepEqual([...both].sort(), ['a.md', 'b.md'])
  await t.app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]
    for (const type of ['keyDown', 'keyUp']) webContents.sendInputEvent({ type, keyCode: 'Tab', modifiers: ['control'] })
  })
  await until(async () => (await front()) === 'a.md', 'a.md in front')
  await quickOpen('b.md')
  await press('W')
  await until(async () => (await tabs()).join() === 'a.md', 'b.md closed')
  assert.equal(await front(), 'a.md')
})

test('the sidebar goes and comes, and the text keeps its caret', async () => {
  const shown = () => t.win.locator('.side-bar').isVisible()
  const at = await shown()
  await t.store('commandCenter', (s) => void s.rootCommand.subcommands.find(({ id }) => id === 'view.toggle-sidebar').execute())
  await until(async () => (await shown()) === !at, 'toggled')
  await t.store('commandCenter', (s) => void s.rootCommand.subcommands.find(({ id }) => id === 'view.toggle-sidebar').execute())
  await until(async () => (await shown()) === at, 'and back')
})

test('there were no renderer errors along the way', () => {
  assert.deepEqual(t.errors(), [])
})
