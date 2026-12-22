// The app around the editor: command palette, preferences and the find bar.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, until } from '../harness.mjs'

let t
let win

// What a menu item or its keyboard shortcut sends to the window.
const fromMenu = (channel, ...args) =>
  t.app.evaluate(
    ({ BrowserWindow }, [channel, args]) =>
      BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args),
    [channel, args]
  )
const runCommand = async (name) => {
  await fromMenu('mt::show-command-palette')
  const input = win.locator('.command-palette input')
  await input.waitFor()
  await input.pressSequentially(name)
  await until(
    async () => (await win.locator('.command-palette li').first().textContent()).includes(name),
    `"${name}" listed first`
  )
  await win.keyboard.press('Enter')
}

before(async () => {
  t = await startApp({ open: ['kitchen-sink.md'] })
  win = t.win
})
after(() => t?.close())

test('a command palette command that mirrors a menu item runs', async () => {
  const tabs = await t.store('editor', (s) => s.tabs.length)
  await runCommand('New Tab')
  await until(async () => (await t.store('editor', (s) => s.tabs.length)) === tabs + 1, 'a new tab')
  await runCommand('Close Tab')
  await until(async () => (await t.store('editor', (s) => s.tabs.length)) === tabs, 'the tab closed')
})

test('changing the zoom preference zooms the window', async () => {
  await t.store('preferences', (s) => (s.zoom = 1.25))
  await until(
    () => t.app.evaluate(({ BrowserWindow }) => Math.abs(BrowserWindow.getAllWindows()[0].webContents.getZoomFactor() - 1.25) < 0.01),
    'zoom factor applied'
  )
  await t.store('preferences', (s) => (s.zoom = 1))
})

test('the preference search finds a setting and opens its page', async () => {
  const opened = t.app.waitForEvent('window')
  await t.app.evaluate(({ ipcMain }) => ipcMain.emit('app-create-settings-window', 'general'))
  const prefs = await opened
  try {
    const input = prefs.locator('.pref-autocomplete input')
    await input.waitFor()
    await input.pressSequentially('footnote')
    const hit = prefs.locator('.el-autocomplete-suggestion li', { hasText: 'footnote' }).first()
    await hit.waitFor()
    assert.match(await hit.locator('.name').textContent(), /Markdown/)
    await hit.click()
    await prefs.waitForFunction(() => location.hash.endsWith('/preference/markdown'))
  } finally {
    await prefs.close()
  }
})

test('folder exclude patterns are kept without the spaces between them, also when the window closes at once', async () => {
  const opened = t.app.waitForEvent('window')
  await t.app.evaluate(({ ipcMain }) => ipcMain.emit('app-create-settings-window', 'general'))
  const prefs = await opened
  const patterns = () => t.store('preferences', (s) => [...s.treePathExcludePatterns])
  try {
    const box = prefs.locator('.pref-text-box-item input').first()
    await box.click()
    await box.pressSequentially('build,')
    await until(async () => (await patterns()).join() === 'build', 'the first pattern')
    assert.equal(await box.inputValue(), 'build,')
    await box.pressSequentially(' *.tmp')
  } finally {
    // As the writer closes it: `prefs.close()` would skip the page's goodbye.
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].close())
    await until(() => prefs.isClosed(), 'the preferences closed')
  }
  await until(async () => (await patterns()).join('|') === 'build|*.tmp', 'both patterns')
})

test('the find bar counts the matches', async () => {
  await t.editor().click()
  await fromMenu('mt::editor-edit-action', 'find')
  await win.locator('.search-bar input').first().pressSequentially('item')
  await until(async () => (await win.locator('.search-bar .search-result').textContent()).trim() === '1 / 3', 'match count shown')
  await win.keyboard.press('Enter')
  await until(async () => (await win.locator('.search-bar .search-result').textContent()).trim() === '2 / 3', 'next match')
  await win.locator('.search-bar .close-search').click()
})

test('Replace opens with the search field focused, so typing does not go into the document', async () => {
  await t.editor().click()
  const before = await t.markdown()
  await fromMenu('mt::editor-edit-action', 'replace')
  await until(() => win.evaluate(() => document.activeElement?.closest('.search-bar') !== null), 'search field focused')
  await win.keyboard.type('nested')
  assert.equal(await t.markdown(), before)
  await win.locator('.search-bar .close-search').click()
})

test('many open tabs scroll in their strip instead of stretching the editor off screen', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `a-long-file-name-for-tab-number-${i + 1}.md`)
  for (const name of names) {
    await t.store('project', (s, name) => {
      s.START_CREATE({ dirname: s.projectTree.pathname, type: 'file' })
      s.CREATE_FILE_DIRECTORY(name)
    }, name)
    await until(() => t.store('editor', (s, name) => s.currentFile.filename === name, name), `${name} opened`)
  }

  const layout = await win.evaluate(() => {
    const strip = document.querySelector('.scrollable-tabs').getBoundingClientRect()
    const active = document.querySelector('.scrollable-tabs li.active').getBoundingClientRect()
    const editor = document.querySelector('.text-editor').getBoundingClientRect()
    return {
      window: window.innerWidth,
      editorRight: editor.right,
      activeInView: active.left >= strip.left - 1 && active.right <= strip.right + 1
    }
  })
  assert.ok(layout.editorRight <= layout.window + 1, `editor ends inside the window (${layout.editorRight} of ${layout.window})`)
  assert.ok(layout.activeInView, 'the active tab is scrolled into view')

  // Picking an early file in the sidebar scrolls the strip back to its tab.
  await win.locator('.nav-row.file', { hasText: 'kitchen-sink' }).click()
  await until(
    () => win.evaluate(() => {
      const strip = document.querySelector('.scrollable-tabs').getBoundingClientRect()
      const active = document.querySelector('.scrollable-tabs li.active')
      const box = active.getBoundingClientRect()
      return active.textContent.includes('kitchen-sink') && box.left >= strip.left - 1 && box.right <= strip.right + 1
    }),
    'first tab back in view'
  )
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
