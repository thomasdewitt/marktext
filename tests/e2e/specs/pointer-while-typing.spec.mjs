// The mouse pointer is hidden while typing and comes back when the mouse moves
// (editor/pointerWhileTyping.js). Read from the cursor style the page asks for
// over the text, since a test cannot see the pointer itself.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

let t
let win
before(async () => {
  t = await startWith('Some text to type after.\n')
  win = t.win
})
after(() => t?.close())

/** The cursor style over the editor's first line. */
const pointer = () => win.evaluate(() => getComputedStyle(document.querySelector('.text-editor .cm-line')).cursor)

const pointAtText = async (dx = 0) => {
  const box = await t.boxOf('Some text')
  await win.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2)
}

// On macOS the system hides the pointer, which leaves the style as it is.
test('typing hides the pointer and moving the mouse brings it back', { skip: process.platform === 'darwin' }, async () => {
  await t.caretAtEndOf('after.')
  await pointAtText()
  await t.settle()
  assert.notEqual(await pointer(), 'none')

  await t.type(' More')
  await until(async () => (await pointer()) === 'none', 'the pointer is hidden after typing')

  await pointAtText(5)
  await until(async () => (await pointer()) !== 'none', 'the pointer is back after the mouse moves')
})

test('a shortcut or a modifier alone leaves the pointer showing', async () => {
  await pointAtText(10)
  await t.settle()
  await win.keyboard.press('Shift')
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Control+ArrowLeft')
  await t.settle()
  assert.notEqual(await pointer(), 'none')
})
