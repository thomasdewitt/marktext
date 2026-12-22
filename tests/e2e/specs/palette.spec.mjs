// The command palette and Quick Open, used the way they are: open, type, Enter.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({
    project: false,
    open: ['a.md', 'b.md'],
    files: { 'a.md': 'first line\nsecond line\n', 'b.md': 'bee\n' }
  })
})
after(() => t?.close())

const menu = (id) =>
  t.app.evaluate(({ BrowserWindow }, [channel, ...args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args), id)
const input = () => t.win.locator('.command-palette input')
const front = () => t.store('editor', (s) => s.currentFile.filename)
const openPalette = async (channel = ['mt::show-command-palette']) => {
  await menu(channel)
  await until(() => t.win.evaluate(() => document.activeElement === document.querySelector('.command-palette input')), 'the field focused')
}
const closed = () => until(async () => !(await input().isVisible()), 'the palette closed')

test('Quick Open works with files open and no folder', async () => {
  const other = (await front()) === 'a.md' ? 'b.md' : 'a.md'
  await openPalette(['mt::execute-command-by-id', 'file.quick-open'])
  await until(async () => (await t.win.locator('.command-palette li').count()) === 2, 'both tabs listed')
  await t.type(other)
  await t.press('Enter')
  await until(async () => (await front()) === other, `${other} in front`)
})

test('Enter at once runs what was typed, not what was listed before', async () => {
  const tabs = await t.store('editor', (s) => s.tabs.length)
  await openPalette()
  await t.win.keyboard.insertText('New Tab')
  await t.press('Enter')
  await until(async () => (await t.store('editor', (s) => s.tabs.length)) === tabs + 1, 'a new tab')
  await closed()
})

test('words are found in any order', async () => {
  await openPalette()
  await t.type('tab close')
  assert.match(await t.win.locator('.command-palette li').first().textContent(), /Close Tab/)
  await t.press('Enter')
  await until(async () => (await t.store('editor', (s) => s.tabs.length)) === 2, 'closed again')
  await closed()
})

test('after Escape, typing goes on in the text', async () => {
  await openPalette(['mt::execute-command-by-id', 'file.quick-open'])
  await t.type('a.md')
  await t.press('Enter')
  await until(async () => (await front()) === 'a.md', 'a.md in front')
  await closed()
  await t.caretAtEndOf('first line')
  await openPalette()
  await t.type('zzz')
  await t.press('Escape')
  await closed()
  await t.settle()
  await t.type('!')
  assert.match(await t.markdown(), /^first line!\n/)
})

test('Duplicate and Delete Paragraph act on the line, and undo', async () => {
  await t.caretAtEndOf('second line')
  const before = await t.markdown()
  for (const [name, expected] of [
    ['Duplicate', /second line\nsecond line\n/],
    ['Delete Paragraph', /first line!\nsecond line\n$/]
  ]) {
    await openPalette()
    await t.type(name)
    await t.press('Enter')
    await until(async () => expected.test(await t.markdown()), `${name} done`)
    await closed()
  }
  assert.equal(await t.markdown(), before)
})

test('Rename, run from the palette, takes the new name at once', async () => {
  await openPalette()
  await t.type('rename')
  await t.press('Enter')
  await t.win.locator('.rename input').waitFor()
  await until(() => t.win.evaluate(() => document.activeElement === document.querySelector('.rename input')), 'the field focused')
  await t.type('renamed') // over the name, not its extension
  await t.press('Enter')
  await until(async () => (await front()) === 'renamed.md', 'renamed')
})

test('there were no renderer errors along the way', () => {
  assert.deepEqual(t.errors(), [])
})
