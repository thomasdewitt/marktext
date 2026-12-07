// HTML in a document is edited as its source text: the blog preview pane shows the
// HTML itself, and the editor shows the tags of an iframe, not a frame.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'

const IFRAME = '<iframe src="plots/one.html" width="800" height="420"></iframe>'
const DOCUMENT = ['Above.', '', IFRAME, 'A standard result follows on the next line.', '', 'Below.', ''].join('\n')

let t
before(async () => {
  t = await startWith(DOCUMENT)
})
after(() => t?.close())

test('an iframe is shown as its source, not as a frame', async () => {
  await t.clickOn('Below.')
  await t.boxOf(IFRAME)
  assert.equal(await t.editor().locator('iframe').count(), 0)
})

test('typing a line like <div> and pressing Enter keeps it text', async () => {
  await t.openDocument('Start.\n')
  await t.clickOn('Start.', { at: 1 })
  await t.press('End')
  await t.press('Enter')
  await t.type('<div>')
  await t.press('Enter')
  await t.type('inside')
  assert.equal(await t.markdown(), 'Start.\n\n<div>\n\ninside\n')
})

test('pasting one HTML element gives its source', async () => {
  await t.openDocument('Start.\n\nEnd.\n')
  await t.app.evaluate(({ clipboard }) => clipboard.writeText('<section>pasted</section>'))
  await t.clickOn('Start.', { at: 1 })
  await t.press('End')
  await t.press('Enter')
  await t.shortcut('Control+v')
  assert.equal(await t.markdown(), 'Start.\n\n<section>pasted</section>\n\nEnd.\n')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
