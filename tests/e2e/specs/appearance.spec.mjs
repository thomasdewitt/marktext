// The colours: Sienna Light or Sienna Dark, following the system's light or
// dark setting unless the Theme menu keeps to one of them.
//
// The system's setting cannot be flipped from a test. Two stand-ins cover the
// two halves: emulating prefers-color-scheme in the page is what the page sees
// when the system flips, and the Theme menu sets nativeTheme.themeSource, the
// same switch the system's setting goes through in Electron.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

const LIGHT = '#f4efe5'
const DARK = '#18130f'

const pageColour = (win) =>
  win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--editorBgColor').trim())

const clickMenu = (t, id) =>
  t.app.evaluate(({ Menu, BrowserWindow }, itemId) => {
    const item = Menu.getApplicationMenu().getMenuItemById(itemId)
    item.click(undefined, BrowserWindow.getAllWindows()[0], undefined)
  }, id)

const native = (t) =>
  t.app.evaluate(({ nativeTheme, BrowserWindow }) => ({
    source: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors,
    window: BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase()
  }))

const checked = (t) =>
  t.app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()
      .getMenuItemById('themeMenu')
      .submenu.items.filter((item) => item.checked)
      .map((item) => item.id)
  )

// The page can have its colours a moment before the menu has its mark.
const untilChecked = (t, id) =>
  until(async () => (await checked(t)).join() === id, `only ${id} is marked in the menu`)

test('a saved theme that is gone lands on following the system', async () => {
  const t = await startApp({ project: false, preferences: { theme: 'one-dark', autoSwitchTheme: 0 } })
  try {
    assert.equal(await t.store('preferences', (s) => s.appearance), 'system')
    const saved = JSON.parse(fs.readFileSync(path.join(t.userData, 'preferences.json'), 'utf8'))
    assert.equal(saved.appearance, 'system')
    assert.equal('theme' in saved, false)
    assert.equal('autoSwitchTheme' in saved, false)

    const { source, dark } = await native(t)
    assert.equal(source, 'system')
    assert.deepEqual(await checked(t), ['appearance-system'])
    assert.equal(await pageColour(t.win), dark ? DARK : LIGHT)
    assert.deepEqual(t.errors(), [])
  } finally {
    await t.close()
  }
})

test('the page changes over when the system does', async () => {
  const t = await startApp({ project: false })
  try {
    await t.win.emulateMedia({ colorScheme: 'dark' })
    await until(async () => (await pageColour(t.win)) === DARK, 'Sienna Dark')
    await t.win.emulateMedia({ colorScheme: 'light' })
    await until(async () => (await pageColour(t.win)) === LIGHT, 'Sienna Light')
    await t.win.emulateMedia({ colorScheme: null })
    assert.deepEqual(t.errors(), [])
  } finally {
    await t.close()
  }
})

test('the Theme menu keeps to one, and back to the system', async () => {
  const t = await startApp({ project: false })
  try {
    await clickMenu(t, 'appearance-dark')
    await until(async () => (await pageColour(t.win)) === DARK, 'Sienna Dark')
    assert.deepEqual(await native(t), { source: 'dark', dark: true, window: DARK })
    await untilChecked(t, 'appearance-dark')
    assert.equal(await t.store('preferences', (s) => s.appearance), 'dark')

    await clickMenu(t, 'appearance-light')
    await until(async () => (await pageColour(t.win)) === LIGHT, 'Sienna Light')
    assert.deepEqual(await native(t), { source: 'light', dark: false, window: LIGHT })
    await untilChecked(t, 'appearance-light')

    await clickMenu(t, 'appearance-system')
    await until(async () => (await native(t)).source === 'system', 'following the system')
    const { dark } = await native(t)
    await until(async () => (await pageColour(t.win)) === (dark ? DARK : LIGHT), 'the system\'s colours')
    await untilChecked(t, 'appearance-system')

    const saved = JSON.parse(fs.readFileSync(path.join(t.userData, 'preferences.json'), 'utf8'))
    assert.equal(saved.appearance, 'system')
    assert.deepEqual(t.errors(), [])
  } finally {
    await t.close()
  }
})
