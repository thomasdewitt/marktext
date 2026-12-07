// Cases found in a review of the Markdown layer with hidden marks: typing by
// an input method beside hidden marks and formulas, characters outside the
// Basic Multilingual Plane, the caret walking across hidden spans, and clicks
// on text whose marks appear under the mouse. Each test states what should
// happen; the ones that fail are bugs still open.
//
// Composition is driven through Chromium's own IME entry points
// (Input.imeSetComposition, then Input.insertText to commit), which raise the
// same compositionstart/update/end events an input method does.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp } from '../harness.mjs'

let t
let win
let cdp

before(async () => {
  t = await startApp({ open: ['hunt.md'], files: { 'hunt.md': 'Start.\n' } })
  win = t.win
  cdp = await win.context().newCDPSession(win)
})
after(() => t?.close())

const start = async (text) => {
  await t.setDocument(text)
  await t.settle()
}
const head = () => t.view((view) => view.state.selection.main.head)

// Compose `steps` one after another, as an input method shows them, then commit `text`.
const compose = async (steps, text) => {
  for (const step of steps) {
    await cdp.send('Input.imeSetComposition', { text: step, selectionStart: step.length, selectionEnd: step.length })
    await t.settle()
  }
  await cdp.send('Input.insertText', { text })
  await t.settle()
}

// Word keys are Option on macOS, Control elsewhere.
const WORD_KEY = process.platform === 'darwin' ? 'Alt' : 'Control'

test('composing right after a bold span writes the composed text once, after it', async () => {
  await start('Some **bold** words.\n')
  await t.caretAfter('**bold**')
  await compose(['に', 'にほ', 'にほん', '日本'], '日本')
  assert.equal(await t.markdown(), 'Some **bold**日本 words.\n')
})

test('composing right after a formula writes the composed text once, after it', async () => {
  await start('Area $x^2$ here.\n')
  await t.caretAfter('$x^2$')
  await compose(['に', 'にほ', '日本'], '日本')
  assert.equal(await t.markdown(), 'Area $x^2$日本 here.\n')
})

test('composing inside a bold span writes the composed text there', async () => {
  await start('Some **bold** words.\n')
  await t.caretAfter('**bo')
  await compose(['に', '日'], '日')
  assert.equal(await t.markdown(), 'Some **bo日ld** words.\n')
})

test('a dead key after a link writes the accented letter', async () => {
  await start('See [site](https://example.com) now.\n')
  await t.caretAfter('(https://example.com)')
  await compose(['´'], 'é')
  assert.equal(await t.markdown(), 'See [site](https://example.com)é now.\n')
})

test('an emoji typed after a bold span is one character to Backspace', async () => {
  await start('Some **bold** words.\n')
  await t.caretAfter('**bold**')
  await cdp.send('Input.insertText', { text: '😀' })
  await t.settle()
  assert.equal(await t.markdown(), 'Some **bold**😀 words.\n')
  await t.press('Backspace')
  await t.settle()
  assert.equal(await t.markdown(), 'Some **bold** words.\n')
})

// Where ArrowRight (or ArrowLeft) puts the caret, press by press, from `from` for `count` presses.
const walk = async (key, from, count) => {
  await t.view((view, at) => {
    view.dispatch({ selection: { anchor: at } })
    view.focus()
  }, from)
  await t.settle()
  const seen = []
  for (let i = 0; i < count; i++) {
    await t.press(key)
    await t.settle()
    seen.push(await head())
  }
  return seen
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

test('ArrowRight and ArrowLeft step one character at a time across hidden marks', async () => {
  const text = 'a **b** [c](https://e.com) <u>d</u> \\* e\n'
  await start(text)
  const end = text.length - 1
  assert.deepEqual(await walk('ArrowRight', 0, end), range(1, end))
  assert.deepEqual(await walk('ArrowLeft', end, end), range(0, end - 1).reverse())
})

test('a double click on a word in bold selects that word', async () => {
  await start('Some words in **boldface** here.\n\nAnother paragraph.\n')
  // The caret elsewhere, so that the marks of the bold span are hidden.
  await t.caretAfter('Another')
  await t.settle()
  const box = await win.locator('.cm-line .mt-strong').first().boundingBox()
  // A little way into the word.
  await win.mouse.dblclick(box.x + box.width * 0.15, box.y + box.height / 2)
  await t.settle()
  const selected = await t.view((view) => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to))
  assert.equal(selected, 'boldface')
})

test('a click on a word in bold leaves the text as it was', async () => {
  await start('Some words in **boldface** here.\n\nAnother paragraph.\n')
  await t.caretAfter('Another')
  await t.settle()
  const box = await win.locator('.cm-line .mt-strong').first().boundingBox()
  await win.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2)
  await t.settle()
  assert.equal(await t.markdown(), 'Some words in **boldface** here.\n\nAnother paragraph.\n')
})

// The line reads "Some bold words." with the marks hidden. Word-wise deletion
// takes the word the writer sees, with its marks, never the hidden marks alone
// (which leaves a stray ** on screen and the format undone).
const BOLD_LINE = 'Some **bold** words.\n'
const caretAt = async (offset) => {
  await t.view((view, at) => {
    view.dispatch({ selection: { anchor: at } })
    view.focus()
  }, offset)
  await t.settle()
}

test('Ctrl+Backspace just after a bold word deletes the word', async () => {
  await start(BOLD_LINE)
  await caretAt(BOLD_LINE.indexOf('words'))
  await t.press(`${WORD_KEY}+Backspace`)
  await t.settle()
  assert.equal(await t.markdown(), 'Some words.\n')
})

test('Ctrl+Delete just before a bold word deletes the word', async () => {
  await start(BOLD_LINE)
  await caretAt('Some'.length)
  await t.press(`${WORD_KEY}+Delete`)
  await t.settle()
  assert.equal(await t.markdown(), 'Some words.\n')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
