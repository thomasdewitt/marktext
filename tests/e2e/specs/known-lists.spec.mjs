// Taking list items apart from the keyboard: Backspace at an item's start, and
// Enter on an item emptied of its text.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'

let t
before(async () => {
  t = await startWith('\n')
})
after(() => t?.close())

test('Backspace at the start of a middle item takes its marker, then its indent, then joins it to the line above', async () => {
  await t.openDocument('- one\n- two\n- three\n')
  await t.clickOn('two', { at: 0 })
  await t.press('Backspace')
  assert.equal(await t.markdown(), '- one\n  two\n- three\n')
  await t.press('Backspace')
  assert.equal(await t.markdown(), '- one\ntwo\n- three\n')
  await t.press('Backspace')
  assert.equal(await t.markdown(), '- onetwo\n- three\n')
  assert.deepEqual(await t.caret(), { caret: '- one|two' })
})

test('Enter on an emptied item splits the list there, its sublist going on after the break', async () => {
  await t.openDocument('- one\n- two\n  - sub\n- three\n')
  await t.clickOn('two', { at: 1 })
  for (let i = 0; i < 3; i++) await t.press('Backspace')
  assert.deepEqual(await t.caret(), { caret: '- |' })
  await t.press('Enter')
  assert.equal(await t.markdown(), '- one\n\n\n\n  - sub\n- three\n')
  assert.deepEqual(await t.view((view) => view.state.doc.lineAt(view.state.selection.main.head).number), 3)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
