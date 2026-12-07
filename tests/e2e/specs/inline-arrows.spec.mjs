// Moving the caret between paragraphs with the arrow keys.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'

const DOCUMENT = [
  'The quick brown fox jumps over the lazy dog near the bank.',
  'Short.',
  'Another fairly long paragraph of text that we will navigate through.',
  ''
].join('\n\n')

let t
before(async () => {
  t = await startWith(DOCUMENT)
})
after(() => t?.close())

const caretX = () =>
  t.win.evaluate(() => document.getSelection().getRangeAt(0).getClientRects()[0].left)

test('ArrowDown and ArrowUp keep the caret column across paragraphs and the blank lines between them', async () => {
  await t.openDocument(DOCUMENT)
  await t.clickOn('jumps')
  const startX = await caretX()

  await t.press('ArrowDown')
  assert.deepEqual(await t.caret(), { caret: '|' })
  await t.press('ArrowDown')
  assert.deepEqual(await t.caret(), { caret: 'Short.|' })

  // The short paragraph in between does not change the column that is aimed for.
  await t.press('ArrowDown')
  await t.press('ArrowDown')
  assert.match((await t.caret()).caret, /^Another fairly long/)
  assert.ok(Math.abs((await caretX()) - startX) < 8, 'caret is under where it started')

  for (let presses = 0; presses < 4; presses++) await t.press('ArrowUp')
  assert.match((await t.caret()).caret, /^The quick brown fox/)
  assert.ok(Math.abs((await caretX()) - startX) < 8, 'caret is back where it started')
})

test('ArrowDown and ArrowRight at the end of the document change nothing and stop there', async () => {
  await t.openDocument(DOCUMENT)
  await t.clickOn('navigate')
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'End', 'ArrowRight', 'ArrowRight']) {
    await t.press(key)
  }
  assert.equal(await t.markdown(), DOCUMENT)
  assert.ok(await t.view((view) => view.state.selection.main.head === view.state.doc.length), 'the caret is at the end')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
