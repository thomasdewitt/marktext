// Places where the caret went somewhere a writer could not type, or not where the key
// pressed should have put it.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startWith } from './inline.helpers.mjs'

// Start and end of the document: Ctrl+Home/End, and Cmd+Home/End on macOS.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let t
before(async () => {
  t = await startWith('\n')
})
after(() => t?.close())

// Type `text` into an empty document and return the markdown it becomes.
const typed = async (text) => {
  await t.openDocument('')
  await t.editor().click()
  await t.win.keyboard.type(text, { delay: 10 })
  return (await t.markdown()).replace(/\n+$/, '')
}

for (const text of ['x ![img](missing.png) y', '![img](missing.png) y', 'x ![]() y']) {
  test(`typing goes on behind a picture that is not showing: ${text}`, async () => {
    assert.equal(await typed(text), text)
    assert.deepEqual(await t.caret(), { caret: `${text}|` })
  })
}

test('the caret can be put behind a picture that is not showing at the end of a line', async () => {
  await t.openDocument('x ![img](missing.png)\n\nnext\n')
  await t.clickOn('next', { at: 0 })
  // Over the blank line, to the end of the picture's line.
  await t.press('ArrowLeft')
  await t.press('ArrowLeft')
  assert.deepEqual(await t.caret(), { caret: 'x ![img](missing.png)|' })
  await t.type('Z')
  assert.equal(await t.markdown(), 'x ![img](missing.png)Z\n\nnext\n')
})

test('typing at the end of a line with a picture shown below it keeps the line break after it', async () => {
  // A 2×2 PNG beside the document.
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwnwEJMBDkAAAq3gL+3VvLGQAAAABJRU5ErkJggg=='
  fs.writeFileSync(path.join(t.workspace, 'dot.png'), Buffer.from(dot, 'base64'))
  await t.openDocument('x ![img](dot.png)\n\nnext\n')
  await t.win.waitForSelector('.text-editor .mt-image img')
  await t.caretAtEndOf('x ![img]')
  await t.type('Z')
  assert.equal(await t.markdown(), 'x ![img](dot.png)Z\n\nnext\n')
})

// Open `markdown`, click in the middle of `word`, press `key` and type an X.
const pressAndType = async (markdown, word, key) => {
  await t.openDocument(markdown)
  await t.clickOn(word)
  await t.press(key)
  await t.type('X')
  return t.markdown()
}

test('Ctrl+Home goes to the start of the document, from the first line and from a later one', async () => {
  assert.equal(await pressAndType('line one\n\nafter\n', 'one', `${MOD}+Home`), 'Xline one\n\nafter\n')
  assert.equal(await pressAndType('line one\n\nafter\n', 'after', `${MOD}+Home`), 'Xline one\n\nafter\n')
  // The very start, in front of a heading's or an item's marker.
  for (const markdown of ['# line one\n\nafter\n', '- line one\n- two\n']) {
    await t.openDocument(markdown)
    await t.clickOn('one')
    await t.press(`${MOD}+Home`)
    assert.deepEqual(await t.caret(), { caret: `|${markdown.split('\n')[0]}` })
  }
})

test('Ctrl+End goes to the end of the document, the line after the last newline', async () => {
  for (const word of ['one', 'after']) {
    await t.openDocument('line one\n\nafter\n')
    await t.clickOn(word)
    await t.press(`${MOD}+End`)
    assert.ok(await t.view((view) => view.state.selection.main.head === view.state.doc.length), `from "${word}"`)
  }
})

test('Ctrl+Shift+Home and Ctrl+Shift+End select up to the ends of the document', async () => {
  const select = async (word, key) => {
    await t.openDocument('line one\n\nmiddle\n\nafter\n')
    await t.clickOn(word, { at: 1 })
    await t.press(key)
    return t.caret()
  }
  assert.deepEqual(await select('line', `${MOD}+Shift+Home`), {
    anchor: 'line| one',
    focus: '|line one',
    selected: 'line'
  })
  assert.deepEqual(await select('aft', `${MOD}+Shift+End`), { anchor: 'aft|er', focus: '|', selected: 'er\n' })
  assert.equal((await select('mid', `${MOD}+Shift+End`)).selected, 'dle\n\nafter\n')
  assert.equal((await select('mid', `${MOD}+Shift+Home`)).selected, 'line one\n\nmid')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})

// Backspace on the last character after a `\ref{...}` leaves the paragraph ending in
// the reference. In Muya the caret then jumped towards the start of the paragraph.
for (const markdown of [
  'Some words first. The increments in Eqn. \\ref{sf}.\n',
  '$$\na \\label{sf}\n$$\n\nWords $x$ and $y$ first. The increments in Eqn. \\ref{sf}.\n'
]) {
  test(`backspace after a \\ref at the end of a paragraph leaves the caret in place: ${JSON.stringify(markdown)}`, async () => {
    await t.openDocument(markdown)
    await t.clickOn('increments')
    await t.press('End')
    await t.press('Backspace')
    await t.type('Z')
    assert.equal(await t.markdown(), markdown.replace('\\ref{sf}.', '\\ref{sf}Z'))
  })
}
