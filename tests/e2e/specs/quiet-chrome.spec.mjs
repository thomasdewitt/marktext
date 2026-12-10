// The window's own controls stay out of the way of the writing: the title
// bar's document buttons show only while the pointer is at the top of the
// window, and the sidebar folded to its icons shows them only under the
// pointer. And the tab bar's "+" makes a new Markdown or LaTeX file wherever
// the save dialog says.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
let win

before(async () => {
  t = await startApp({ files: { 'notes.md': 'Some words.\n', 'kept.md': 'Already written.\n' }, open: ['notes.md'] })
  win = t.win
})
after(() => t?.close())

const opacityOf = (selector) => win.evaluate((selector) => getComputedStyle(document.querySelector(selector)).opacity, selector)

// Where the pointer goes: the middle of the text, or the top of the window.
const pointerInText = async () => {
  const box = await win.locator('.text-editor').boundingBox()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
}
const pointerAtTop = async () => {
  const box = await win.locator('.text-editor').boundingBox()
  await win.mouse.move(box.x + box.width / 2, 8)
}

// The save dialog answers `filePath` (it cannot be driven from here).
const dialogAnswers = (filePath) =>
  t.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, filePath)

const currentPath = () => t.store('editor', (s) => s.currentFile.pathname)

test('the title bar buttons show only while the pointer is at the top of the window', async () => {
  const button = '[data-testid="toggle-source-code"]'
  await pointerInText()
  await until(async () => (await opacityOf(button)) === '0', 'hidden with the pointer in the text')
  await pointerAtTop()
  await until(async () => (await opacityOf(button)) === '1', 'shown with the pointer at the top')
  await pointerInText()
  await until(async () => (await opacityOf(button)) === '0', 'hidden again')
})

test('folded to its icons, the sidebar shows them only under the pointer', async () => {
  const icons = '.side-bar .left-column > ul'
  // Open: the icons show wherever the pointer is.
  await pointerInText()
  assert.equal(await opacityOf(icons), '1')

  await win.locator('.side-bar .left-column ul:not(.bottom) li').first().click()
  await until(async () => (await win.locator('.side-bar').boundingBox()).width < 50, 'folded')
  await pointerInText()
  await until(async () => (await opacityOf(icons)) === '0', 'hidden with the pointer in the text')
  await win.locator('.side-bar .left-column').hover()
  await until(async () => (await opacityOf(icons)) === '1', 'shown under the pointer')

  await win.locator('.side-bar .left-column ul:not(.bottom) li').first().click()
  await until(async () => (await win.locator('.side-bar').boundingBox()).width > 50, 'open again')
})

test('the tab bar "+" makes the file the save dialog names, in a new folder too, and opens it', async () => {
  const made = path.join(t.workspace, 'papers', 'new paper.tex')
  await dialogAnswers(made)
  await win.locator('[data-testid="new-document"]').click()
  await until(async () => (await currentPath()) === made, 'the new file is the tab in front')
  assert.equal(fs.readFileSync(made, 'utf8'), '')
})

test('a file the save dialog names that is already there is opened as it is', async () => {
  const kept = path.join(t.workspace, 'kept.md')
  await dialogAnswers(kept)
  await win.locator('[data-testid="new-document"]').click()
  await until(async () => (await currentPath()) === kept, 'the file is the tab in front')
  assert.equal(fs.readFileSync(kept, 'utf8'), 'Already written.\n')
  assert.equal(await t.markdown(), 'Already written.\n')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})

test('with no tab open, "New File" asks the save dialog too', async () => {
  const empty = await startApp({ files: { 'notes.md': 'Some words.\n' } })
  try {
    const made = path.join(empty.workspace, 'chapter.md')
    await empty.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, made)
    await empty.win.locator('[data-testid="new-document-empty"]').click()
    await until(async () => (await empty.store('editor', (s) => s.currentFile.pathname)) === made, 'the new file is open')
    assert.equal(fs.readFileSync(made, 'utf8'), '')
    assert.deepEqual(empty.errors(), [])
  } finally {
    await empty.close()
  }
})

test('with no tab open, "Open Blog Post..." shows the File menu\'s dialog', async () => {
  const empty = await startApp({ files: { 'notes.md': 'Some words.\n' } })
  try {
    await empty.win.locator('[data-testid="open-blog-post-empty"]').click()
    await empty.win.locator('[data-testid="blog-create-note"]').waitFor({ state: 'visible' })
    assert.deepEqual(empty.errors(), [])
  } finally {
    await empty.close()
  }
})
