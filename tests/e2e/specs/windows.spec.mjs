// Windows and files coming to them from outside: another launch with a file, the
// Dock icon on macOS.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
before(async () => {
  t = await startApp({ project: false, open: ['a.md'], files: { 'a.md': 'a\n', 'b.md': 'b\n' } })
})
after(() => t?.close())

const at = (name) => path.join(t.workspace, name)
const front = () => t.store('editor', (s) => s.currentFile.filename || null)
const count = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
// What `marktext <file>` does when the app is already running.
const launchAgain = (...files) =>
  t.app.evaluate(({ app }, [names, cwd]) => app.emit('second-instance', {}, ['marktext', ...names], cwd), [files.map(at), t.workspace])

test('a file given to a second launch opens as a tab of the window there is', async () => {
  await launchAgain('b.md')
  await until(async () => (await front()) === 'b.md', 'b.md in front')
  assert.equal(await count(), 1)
})

test('one that is open already comes to the front, unsaved text and all', async () => {
  await t.settle()
  await t.store('editor', (s) => void s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.filename === 'a.md')))
  await t.settle()
  await t.caretAtEndOf('a')
  await t.type(' typed')
  await launchAgain('b.md')
  await until(async () => (await front()) === 'b.md', 'b.md in front')
  await launchAgain('a.md')
  await until(async () => (await front()) === 'a.md', 'a.md in front')
  assert.equal(await t.markdown(), 'a typed\n')
  assert.equal(await t.store('editor', (s) => s.tabs.length), 2)
})

test('also with the preferences window open', async () => {
  await t.app.evaluate(({ ipcMain }) => ipcMain.emit('app-create-settings-window'))
  await until(async () => (await count()) === 2, 'the preferences window')
  await launchAgain('b.md')
  await until(async () => (await front()) === 'b.md', 'b.md in front')
  assert.equal(await count(), 2)
})

test('macOS: with every window closed, the Dock icon opens one', async () => {
  await t.app.evaluate(({ app, BrowserWindow }) => {
    app.removeAllListeners('window-all-closed')
    app.on('window-all-closed', () => {}) // macOS stays running
    globalThis.__failed = []
    process.on('uncaughtException', (error) => globalThis.__failed.push(error.message))
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
  })
  await until(async () => (await count()) === 0, 'all closed')
  await new Promise((resolve) => setTimeout(resolve, 300))
  const error = await t.app.evaluate(({ app }) => {
    try {
      app.emit('activate')
    } catch (thrown) {
      return thrown.message
    }
  })
  assert.equal(error, undefined)
  await until(async () => (await count()) === 1, 'a window')
  assert.deepEqual(await t.app.evaluate(() => globalThis.__failed), [])
})
