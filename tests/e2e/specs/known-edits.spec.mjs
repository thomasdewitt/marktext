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
    document.querySelector('#ag-editor-id').dispatchEvent(event)
  }, text)

/** What is wrong with the block tree: containers with nothing in them. */
const emptyContainers = () =>
  t.win.evaluate(() => {
    const found = []
    const walk = (block) => {
      if (/^(li|ul|ol|p|blockquote)$/.test(block.type) && !block.children.length) found.push(block.type)
      block.children.forEach(walk)
    }
    document.querySelector('#ag-editor-id').parentElement.muya.contentState.blocks.forEach(walk)
    return found
  })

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
  assert.equal(await t.markdown(), '## hetwo\n\nlinesXad\n')
})

test('Enter in an empty nested item that was all its item held moves it out a level', async () => {
  await t.openDocument('- a\n- b\n')
  await t.clickOn('b', { clickCount: 3 })
  await t.type('1. ')
  assert.equal(await t.markdown(), '- a\n- 1. \n')
  await t.press('Enter')
  await t.type('c')
  assert.equal(await t.markdown(), '- a\n- c\n')
  assert.deepEqual(await emptyContainers(), [])
})

test('the paragraph menu leaves a code block in a list a code block', async () => {
  const markdown = '- a\n  \n  ```\n  code\n  ```\n'
  await t.openDocument(markdown)
  await t.clickOn('code', { at: 1 })
  for (const type of ['paragraph', 'heading 1', 'blockquote']) {
    await t.app.evaluate(
      ({ BrowserWindow }, type) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-paragraph-action', { type }),
      type
    )
    await t.settle()
  }
  assert.equal(await t.markdown(), markdown)
  assert.deepEqual(t.errors(), [])
})

test('typing over a selection from a paragraph into a code block', async () => {
  await t.openDocument('para\n\n```\ncode\n```\n')
  await t.clickOn('para', { at: 0.5 })
  const box = await t.boxOf('code')
  await t.win.keyboard.down('Shift')
  await t.win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await t.win.keyboard.up('Shift')
  await t.settle()
  await t.type('X')
  assert.equal(await t.markdown(), 'paX\n\n```\nde\n```\n')
  assert.deepEqual(t.errors(), [])
})

test('a picture in the text of a link stays whole when a selection starts in the link', async () => {
  await t.openDocument('[a ![](images/none.png) b](https://example.com)\n\nother\n')
  await t.clickOn('other', { at: 1 })
  await t.press('Shift+ArrowUp')
  await t.press('Shift+Home')
  await t.settle()
  const image = t.win.locator('#ag-editor-id .ag-inline-image')
  assert.equal(await image.locator('.ag-image-container').count(), 1)
  await t.app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-format-action', { type: 'strong' })
  )
  await t.settle()
  assert.equal(await image.locator('.ag-image-container').count(), 1)
  assert.deepEqual(t.errors().filter((line) => !/Failed to load resource/.test(line)), [])
})

test('turning a list item into a quote is a step undo and redo know', async () => {
  await t.openDocument('- a\n- b\n')
  await t.clickOn('b', { at: 1 })
  const send = (channel, value) =>
    t.app.evaluate(({ BrowserWindow }, [channel, value]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, value), [channel, value])
  await send('mt::editor-paragraph-action', { type: 'blockquote' })
  const quoted = await t.markdown()
  assert.equal(quoted, '- a\n- > b\n')
  await send('mt::editor-edit-action', 'undo')
  assert.equal(await t.markdown(), '- a\n- b\n')
  await send('mt::editor-edit-action', 'redo')
  assert.equal(await t.markdown(), quoted)
})

test('Select All twice in a table whose rows an edit made shorter selects every cell', async () => {
  await t.openDocument('| h | k |\n| - | - |\n| a1 | a2 |\n| b1 | b2 |\n| c1 | c2 |\n')
  // Deleting a selection from one row into the next leaves both rows a cell short
  // (saved with an empty cell).
  await t.clickOn('a1', { at: 1 })
  const b1 = await t.boxOf('b1')
  await t.win.keyboard.down('Shift')
  await t.win.mouse.click(b1.x + b1.width, b1.y + b1.height / 2)
  await t.win.keyboard.up('Shift')
  await t.settle()
  await t.press('Backspace')
  assert.equal(await t.markdown(), '| h   | k   |\n| --- | --- |\n| a1  |     |\n| b2  |     |\n| c1  | c2  |\n')
  await t.clickOn('c1', { at: 1 })
  const send = (channel, value) =>
    t.app.evaluate(({ BrowserWindow }, [channel, value]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, value), [channel, value])
  await send('mt::editor-edit-action', 'selectAll')
  await t.settle()
  await send('mt::editor-edit-action', 'selectAll')
  await t.settle()
  await t.press('Backspace')
  assert.equal(await t.markdown(), '|     |     |\n| --- | --- |\n|     |     |\n|     |     |\n|     |     |\n')
  assert.deepEqual(t.errors(), [])
})

test('cutting selected table cells empties them, as one undo step', async () => {
  const markdown = '| a | b |\n| --- | --- |\n| c | d |\n'
  await t.openDocument(markdown)
  // Drag from one cell into the next to select both.
  const c = await t.boxOf('c')
  const d = await t.boxOf('d')
  await t.win.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await t.win.mouse.down()
  await t.win.mouse.move(d.x + d.width / 2, d.y + d.height / 2, { steps: 5 })
  await t.win.mouse.up()
  await t.settle()
  await t.win.evaluate(() => {
    const event = new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
    document.querySelector('#ag-editor-id').dispatchEvent(event)
  })
  assert.equal(await t.markdown(), '| a   | b   |\n| --- | --- |\n|     |     |\n')
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-edit-action', 'undo'))
  assert.equal(await t.markdown(), '| a   | b   |\n| --- | --- |\n| c   | d   |\n')
  assert.deepEqual(t.errors(), [])
})

test('typing over a selection from code into a task item keeps its checkbox', async () => {
  await t.openDocument('```\ncode\n```\n\n- [ ] task\n')
  await t.clickOn('code', { at: 0.5 })
  const task = await t.boxOf('task')
  await t.win.keyboard.down('Shift')
  await t.win.mouse.click(task.x + task.width / 2, task.y + task.height / 2)
  await t.win.keyboard.up('Shift')
  await t.settle()
  await t.type('X')
  assert.equal(await t.markdown(), '```\ncoX\n```\n\n- [ ] sk\n')
  assert.deepEqual(t.errors(), [])
})

test('Enter before four spaces makes indented code with the caret at its start', async () => {
  // As after Delete joined a paragraph's second line, indented four spaces, to its first.
  await t.openDocument('one    two\n')
  await t.clickOn('one', { at: 1 })
  await t.press('Enter')
  await t.settle()
  await t.type('X')
  assert.equal(await t.markdown(), 'one\n\n    Xtwo\n')
  assert.deepEqual(t.errors(), [])
})

// Last: on a build with the bug it leaves the app stuck.
test('a paste over a selection the page does not show ends', async () => {
  await t.openDocument('one\n\ntwo\n')
  // The editor holds a selection across both paragraphs, the page's rests on the editor
  // itself (as after Select All and a click on a formula). The paste used to retry forever.
  const done = t.win.evaluate(() => {
    const editor = document.querySelector('#ag-editor-id')
    const { contentState } = editor.parentElement.muya
    const [first, second] = contentState.blocks.map((block) => block.children[0])
    contentState.cursor = { start: { key: first.key, offset: 0 }, end: { key: second.key, offset: 3 } }
    window.getSelection().collapse(editor, 0)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'pasted')
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  const hung = new Promise((resolve) => setTimeout(() => resolve('hung'), 5000).unref())
  assert.notEqual(await Promise.race([done, hung]), 'hung')
  assert.deepEqual(t.errors(), [])
})
