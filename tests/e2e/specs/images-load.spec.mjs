// A picture is drawn below its line once the file has loaded, and only then
// does it have a height. The editor measures it again when it loads, so that
// a click lands on the line under the pointer and a jump to a line far down
// shows that line, however many pictures above it loaded on the way.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

// Start and end of the document: Ctrl+Home/End, and Cmd+Home/End on macOS.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** A PNG `width` × `height` pixels of one grey. */
const png = (width, height) => {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(zlib.crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per sample
  header[9] = 0 // greyscale
  // Each row: filter type 0, then one byte a pixel.
  const rows = Buffer.alloc((width + 1) * height, 0x99)
  for (let row = 0; row < height; row++) rows[row * (width + 1)] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

let t
let win
before(async () => {
  t = await startWith('')
  win = t.win
  fs.writeFileSync(path.join(t.workspace, 'tall.png'), png(120, 300))
})
after(() => t?.close())

/** The heights of the pictures that have loaded, as drawn. */
const loadedHeights = () =>
  win.evaluate(() =>
    [...document.querySelectorAll('.text-editor img')]
      .filter((img) => img.complete && img.naturalHeight > 0)
      .map((img) => Math.round(img.getBoundingClientRect().height))
  )

/** The line the caret is on. */
const caretLine = async () => (await t.caret()).caret.replace('|', '')

test('a click below a picture that has loaded lands on the line clicked', async () => {
  const document = 'Above\n\n![tall](tall.png)\n\nBelow one\n\nBelow two\n'
  await t.openDocument(document)
  await until(async () => (await loadedHeights()).length === 1, 'the picture loaded')
  assert.deepEqual(await loadedHeights(), [300])
  await t.settle()
  await t.clickOn('Below two')
  assert.equal(await caretLine(), 'Below two')
  // What is typed goes into that line.
  await t.type('!')
  const typed = await t.markdown()
  const at = typed.lastIndexOf('!')
  assert.equal(typed.slice(0, at) + typed.slice(at + 1), document)
  assert.ok(at > document.indexOf('Below two'), 'typed into "Below two"')
})

test('Ctrl+End shows the last line, past pictures that load on the way down', async () => {
  const parts = []
  for (let i = 1; i <= 12; i++) parts.push(`Text ${i}`, `![picture ${i}](tall.png)`)
  parts.push('The very end')
  await t.openDocument(parts.join('\n\n') + '\n')
  await t.view((view) => view.focus())
  await t.press(`${MOD}+End`)
  await t.settle()
  await t.press('ArrowUp')
  await t.settle(200)
  assert.equal(await caretLine(), 'The very end')
  const visible = await t.view((view) => {
    const caret = view.coordsAtPos(view.state.selection.main.head)
    const box = view.scrollDOM.getBoundingClientRect()
    return Boolean(caret) && caret.top >= box.top && caret.bottom <= box.bottom
  })
  assert.equal(visible, true, 'the caret is on screen')
  // What is drawn under the caret is the caret's line.
  await t.clickOn('The very end')
  assert.equal(await caretLine(), 'The very end')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
