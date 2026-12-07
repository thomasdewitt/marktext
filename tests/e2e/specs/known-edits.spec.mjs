// Edits the random editing sessions (fuzz-actions) found going wrong, each in the
// smallest form that showed it.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'

let t
before(async () => {
  t = await startWith('\n')
})
after(() => t?.close())

/** Send the editor a paste of `text`, as the system would (paste is plain text). */
const paste = (text) =>
  t.win.evaluate((text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    document.querySelector('.text-editor .cm-content').dispatchEvent(event)
  }, text)

test('a paste into code is in the tab, not only in the editor', async () => {
  await t.openDocument('```\none\n```\n')
  await t.clickOn('one', { at: 1 })
  await paste(' two')
  // The tab's markdown is what a save writes; it was taken before the paste had finished.
  assert.equal(await t.markdown(), '```\none two\n```\n')
})

test('pasting two lines into a heading leaves the caret after the pasted text', async () => {
  await t.openDocument('## head\n')
  await t.clickOn('head', { at: 0.5 })
  await paste('two\nlines')
  await t.type('X')
  assert.equal(await t.markdown(), '## hetwo\nlinesXad\n')
})

test('Enter in an empty nested item that was all its item held moves it out a level', async () => {
  await t.openDocument('- a\n- b\n')
  await t.select('b')
  await t.type('1. ')
  assert.equal(await t.markdown(), '- a\n- 1. \n')
  await t.press('Enter')
  await t.type('c')
  assert.equal(await t.markdown(), '- a\n- c\n')
})

test('turning a list item into a quote is a step undo and redo know', async () => {
  await t.openDocument('- a\n- b\n')
  await t.clickOn('b', { at: 1 })
  await t.menu('quoteBlockMenuItem')
  const quoted = await t.markdown()
  assert.equal(quoted, '- a\n- > b\n')
  await t.menu('Undo')
  assert.equal(await t.markdown(), '- a\n- b\n')
  await t.menu('Redo')
  assert.equal(await t.markdown(), quoted)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
