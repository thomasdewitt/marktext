// Hidden markup and the pointer, the keyboard and input methods
// (languages/reveal.js, languages/words.js), in both layers:
// - what is revealed does not change while a click, double click, triple
//   click or drag is going on, so the text does not move under the pointer;
//   it catches up once the pointer is done;
// - a double click on a rendered formula selects the formula;
// - Ctrl (Alt on macOS) with an arrow crosses a bold word in one press, and
//   with Backspace takes a bold word with its marks;
// - while an input method composes beside a bold word, its marks stay as
//   they were when the composition began.

import fs from 'node:fs'
import path from 'node:path'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const WORD_KEY = process.platform === 'darwin' ? 'Alt' : 'Control'

let t
let win
let cdp
before(async () => {
  t = await startWith('')
  win = t.win
  cdp = await win.context().newCDPSession(win)
})
after(() => t?.close())

/** The text of the editor line that contains `needle`, as drawn. */
const lineText = (needle) =>
  win.evaluate((needle) => {
    const line = [...document.querySelectorAll('.text-editor .cm-line')].find((element) => element.textContent.includes(needle))
    return line ? line.textContent : null
  }, needle)
const selected = () => t.view((view) => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to))

/** Open a document with the caret on its last line, the pointer off the text, and nothing held. */
const open = async (text) => {
  await t.openDocument(text)
  await t.caretAtEndOf('After.')
  await win.mouse.move(1, 1)
  await t.settle()
}

/** Double-click a little way into `text` as drawn. */
const doubleClick = async (text, at = 0.3) => {
  const box = await t.boxOf(text)
  await win.mouse.dblclick(box.x + box.width * at, box.y + box.height / 2)
  await t.settle()
}

const MD = '## Cloud sizes\n\nSee [the paper](https://example.org/p), its **boldface** claim and $x^2 + y$ here.\n\nAfter.\n'

test('a double click selects the word under the pointer in a heading, a link and bold text', async () => {
  for (const word of ['Cloud', 'paper', 'boldface']) {
    await open(MD)
    await doubleClick(word)
    assert.equal(await selected(), word)
  }
})

test('a double click on a rendered formula selects the formula, and it stays rendered between the clicks', async () => {
  await open(MD)
  const box = await win.locator('.text-editor .cm-line .mt-math').first().boundingBox()
  await win.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await t.settle()
  assert.equal(await selected(), '$x^2 + y$')
})

test('a triple click selects the whole line it lands on', async () => {
  await open(MD)
  const box = await t.boxOf('boldface')
  await win.mouse.click(box.x + box.width * 0.3, box.y + box.height / 2, { clickCount: 3 })
  await t.settle()
  assert.equal(await selected(), MD.split('\n')[2])
})

test('during a drag the marks stay as they were, and come back once the button is up', async () => {
  await open(MD)
  const before = await lineText('boldface')
  assert.ok(!before.includes('**'), before)
  const from = await t.boxOf('boldface')
  const to = await t.boxOf('claim')
  await win.mouse.move(from.x + from.width * 0.5, from.y + from.height / 2)
  await win.mouse.down()
  await win.mouse.move(to.x + to.width * 0.5, to.y + to.height / 2, { steps: 5 })
  await t.settle()
  assert.equal(await lineText('boldface'), before)
  await win.mouse.up()
  // The selection starts inside the bold words: once the pointer is done, their marks show.
  await until(async () => (await lineText('boldface')).includes('**boldface**'), 'the marks back after the drag')
  assert.match(await selected(), /^face\*\* cl/)
})

test('a single click in bold text shows its marks once no second click can follow', async () => {
  await open(MD)
  const box = await t.boxOf('boldface')
  await win.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2)
  assert.ok(!(await lineText('boldface')).includes('**'))
  await until(async () => (await lineText('boldface')).includes('**boldface**'), 'the marks shown after the click')
})

test('Ctrl+Right crosses a bold word in one press, and Ctrl+Backspace takes it with its marks', async () => {
  await open('Some **bold** words.\n\nAfter.\n')
  await t.caretAfter('Some')
  await t.press(`${WORD_KEY}+ArrowRight`)
  await t.settle()
  assert.equal((await t.caret()).caret, 'Some **bold**| words.')
  await t.press(`${WORD_KEY}+Shift+ArrowLeft`)
  await t.settle()
  assert.equal(await selected(), '**bold**')
  await t.caretAfter('Some **bold**')
  await t.press(`${WORD_KEY}+Backspace`)
  await t.settle()
  assert.equal(await t.markdown(), 'Some  words.\n\nAfter.\n')
})

test('composing beside a bold word keeps its marks as they were, and hides both once it is committed', async () => {
  await open('Some **bold** words.\n\nAfter.\n')
  await t.caretAfter('**bold**')
  await t.settle()
  assert.ok((await lineText('bold')).includes('**bold**'))
  for (const step of ['に', 'にほ']) {
    await cdp.send('Input.imeSetComposition', { text: step, selectionStart: step.length, selectionEnd: step.length })
    await t.settle()
    assert.ok((await lineText('bold')).includes(`**bold**${step}`), await lineText('bold'))
  }
  await cdp.send('Input.insertText', { text: '日本' })
  await until(async () => (await lineText('bold')) === 'Some bold日本 words.', 'both marks hidden after the commit')
  assert.equal(await t.markdown(), 'Some **bold**日本 words.\n\nAfter.\n')
})

const TEX = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Cloud sizes}',
  'A cascade has \\textbf{boldface} sizes, as \\href{https://example.org/p}{the paper} shows, with $x^2 + y$ here.',
  '',
  'After.',
  '\\end{document}',
  ''
].join('\n')

test('LaTeX: a double click selects the word under the pointer in a heading, bold text and an \\href, and a formula whole', async () => {
  const file = path.join(t.workspace, 'reveal-hold.tex')
  fs.writeFileSync(file, TEX)
  await win.evaluate((pathname) => window.electron.ipcRenderer.send('mt::open-file', pathname, {}), file)
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'reveal-hold.tex'), 'the .tex file in front')
  for (const word of ['Cloud', 'boldface', 'paper']) {
    await t.caretAtEndOf('After.')
    await win.mouse.move(1, 1)
    await t.settle()
    await doubleClick(word)
    assert.equal(await selected(), word)
  }
  await t.caretAtEndOf('After.')
  await win.mouse.move(1, 1)
  await t.settle()
  const box = await win.locator('.text-editor .cm-line .mt-math').first().boundingBox()
  await win.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await t.settle()
  assert.equal(await selected(), '$x^2 + y$')
})

test('LaTeX: Ctrl+Backspace after a bold word takes it with its command', async () => {
  await t.caretAfter('\\textbf{boldface}')
  await win.mouse.move(1, 1)
  await t.press(`${WORD_KEY}+Backspace`)
  await t.settle()
  assert.ok((await t.markdown()).includes('A cascade has  sizes'))
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
