// The sidebar at launch: closed when the app is opened for a file, which then
// has the window to itself; open when the app is opened for nothing in
// particular, or for a folder.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startApp } from '../harness.mjs'

const sidebarShown = async (options) => {
  const t = await startApp(options)
  try {
    const shown = await t.store('layout', (s) => s.showSideBar)
    assert.equal(await t.win.locator('.side-bar').isVisible(), shown, 'the sidebar is drawn as the layout says')
    assert.deepEqual(t.errors(), [])
    return shown
  } finally {
    await t.close()
  }
}

test('opened for a file: the sidebar is closed', async () => {
  assert.equal(await sidebarShown({ project: false, open: ['kitchen-sink.md'] }), false)
})

test('opened for nothing in particular: the sidebar is open', async () => {
  assert.equal(await sidebarShown({ project: false }), true)
})

test('opened for a folder, with a file of it: the sidebar is open', async () => {
  assert.equal(await sidebarShown({ open: ['kitchen-sink.md'] }), true)
})
