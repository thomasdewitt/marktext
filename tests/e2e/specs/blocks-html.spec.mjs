// HTML in a document: the editor has no HTML blocks. What markdown reads as an HTML
// block is edited as ordinary paragraphs of its source text (the blog preview pane
// shows the HTML itself), and the tags of block-level elements such as an iframe stay
// in view.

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

// The top-level blocks of the editor: tag name, and the text a reader sees.
const blocks = () =>
  t.win.evaluate(() =>
    [...document.querySelectorAll('#ag-editor-id > *')].map((el) => ({ tag: el.tagName.toLowerCase(), text: el.innerText.trim() }))
  )

test('an iframe and the line after it are a paragraph showing their source, with the caret elsewhere', async () => {
  await t.clickOn('Below.')
  assert.deepEqual(await blocks(), [
    { tag: 'p', text: 'Above.' },
    { tag: 'p', text: `${IFRAME}\nA standard result follows on the next line.` },
    { tag: 'p', text: 'Below.' }
  ])
  assert.equal(await t.win.locator('#ag-editor-id iframe, #ag-editor-id figure[data-role="HTML"]').count(), 0)
})

test('typing a line like <div> and pressing Enter keeps it a paragraph', async () => {
  await t.openDocument('Start.\n')
  await t.clickOn('Start.', { at: 1 })
  await t.press('End')
  await t.press('Enter')
  await t.type('<div>')
  await t.press('Enter')
  await t.type('inside')
  assert.equal(await t.win.locator('#ag-editor-id figure[data-role="HTML"]').count(), 0)
  assert.equal(await t.markdown(), 'Start.\n\n<div>\n\ninside\n')
})

test('pasting one HTML element gives a paragraph of its source', async () => {
  await t.openDocument('Start.\n\nEnd.\n')
  await t.app.evaluate(({ clipboard }) => clipboard.writeText('<section>pasted</section>'))
  await t.clickOn('Start.', { at: 1 })
  await t.press('End')
  await t.press('Enter')
  await t.shortcut('Control+v')
  assert.equal(await t.win.locator('#ag-editor-id figure[data-role="HTML"]').count(), 0)
  assert.equal(await t.markdown(), 'Start.\n\n<section>pasted</section>\n\nEnd.\n')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
