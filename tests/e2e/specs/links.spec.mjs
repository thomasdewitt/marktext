// Cmd (macOS) or Ctrl and a click on a link follows it: a web address opens
// in the browser, a note in a tab, another file with the system, and a
// `#name` goes to that heading. The click changes nothing in the text and
// leaves the caret where it was. Nothing is really opened here: the main
// process's shell records what it is asked to open.

import fs from 'node:fs'
import path from 'node:path'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let t
let win
let cache
before(async () => {
  // Opening a .tex builds it; the builds go to a throwaway cache.
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-links-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startWith('')
  win = t.win
  await t.app.evaluate(({ shell }) => {
    globalThis.mtOpened = []
    shell.openExternal = async (url) => {
      globalThis.mtOpened.push(['external', url])
    }
    shell.openPath = async (target) => {
      globalThis.mtOpened.push(['path', target])
      return ''
    }
  })
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

/** What the shell was asked to open since the last call. */
const opened = () => t.app.evaluate(() => globalThis.mtOpened.splice(0))

/** Cmd/Ctrl+click in the middle of `text` (or plainly, with `plain`). */
const clickOn = async (text, { plain = false } = {}) => {
  const box = await t.boxOf(text)
  if (!plain) await win.keyboard.down(MOD)
  await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  if (!plain) await win.keyboard.up(MOD)
  await t.settle()
}
const selection = () => t.view((view) => ({ anchor: view.state.selection.main.anchor, head: view.state.selection.main.head }))

const NOTE = 'See [the paper](https://example.org/paper) and https://bare.example.org now.\n\n[ref]: https://ref.example.org\n\nA [reference][REF] too.\n'

test('a link opens from its text, or from its address while that is on screen, and the text and the caret stay as they were', async () => {
  await t.openDocument(NOTE)
  await t.caretAtEndOf('now.')
  const caret = await selection()
  await clickOn('the paper')
  await until(async () => (await t.app.evaluate(() => globalThis.mtOpened.length)) === 1, 'the link opened')
  assert.deepEqual(await opened(), [['external', 'https://example.org/paper']])
  assert.deepEqual(await selection(), caret)
  // The address is hidden until the caret is in it.
  await t.caretAfter('example.org/pa')
  await t.settle()
  const inAddress = await selection()
  await clickOn('example.org/paper')
  await until(async () => (await t.app.evaluate(() => globalThis.mtOpened.length)) === 1, 'the link opened')
  assert.deepEqual(await opened(), [['external', 'https://example.org/paper']])
  assert.deepEqual(await selection(), inAddress)
  assert.equal(await t.markdown(), NOTE)
  assert.equal(await t.isSaved(), true)
})

test('a bare address and a reference link open', async () => {
  await t.openDocument(NOTE)
  await clickOn('bare.example.org')
  await clickOn('reference')
  await until(async () => (await t.app.evaluate(() => globalThis.mtOpened.length)) === 2, 'both opened')
  assert.deepEqual(await opened(), [
    ['external', 'https://bare.example.org'],
    ['external', 'https://ref.example.org']
  ])
})

test('a link to a note opens it in a tab, and a link to another file opens it with the system', async () => {
  fs.writeFileSync(path.join(t.workspace, 'other.md'), 'The other note.\n')
  fs.writeFileSync(path.join(t.workspace, 'data.csv'), 'a,b\n')
  const file = await t.openDocument('Read [the other](other.md) and [the data](data.csv).\n')
  await clickOn('the data')
  await until(async () => (await t.app.evaluate(() => globalThis.mtOpened.length)) === 1, 'the file opened')
  assert.deepEqual(await opened(), [['path', path.join(path.dirname(file), 'data.csv')]])
  await clickOn('the other')
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'other.md'), 'the note in front')
  assert.equal(await t.markdown(), 'The other note.\n')
  assert.deepEqual(await opened(), [])
})

test('a #name goes to the heading with that id, as a jump from the sidebar does', async () => {
  const filler = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')
  // Text below the heading too, so that the view can bring it to the top.
  await t.openDocument(`# Top\n\nSee [the results](#results-and-data).\n\n${filler}\n\n## Results and data\n\n${filler}\n`)
  await clickOn('the results')
  await until(async () => (await t.caret()).caret === '## Results and data|', 'the caret at the heading')
  await t.settle()
  const offset = await t.headingOffset('Results and data')
  assert.ok(offset >= 0 && offset < 60, `the heading is near the top (${offset} px)`)
  assert.deepEqual(await opened(), [])
})

test('a plain click on a link puts the caret in it and opens nothing', async () => {
  await t.openDocument(NOTE)
  await clickOn('the paper', { plain: true })
  const { head } = await selection()
  const start = NOTE.indexOf('the paper')
  assert.ok(head > start && head < start + 'the paper'.length, `the caret in the link's text (at ${head})`)
  assert.deepEqual(await opened(), [])
})

test('Cmd/Ctrl+click beside a link opens nothing', async () => {
  await t.openDocument(NOTE)
  await clickOn('See')
  await clickOn('too.')
  assert.deepEqual(await opened(), [])
  assert.equal(await t.markdown(), NOTE)
})

test('LaTeX: \\href opens from its text and \\url from its address', async () => {
  const file = path.join(t.workspace, 'paper.tex')
  fs.writeFileSync(
    file,
    '\\documentclass{article}\n\\begin{document}\nSee \\href{https://example.org/tex}{the site} and \\url{https://example.org/url}.\n\\end{document}\n'
  )
  await win.evaluate((pathname) => window.electron.ipcRenderer.send('mt::open-file', pathname, {}), file)
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'paper.tex'), 'the .tex file in front')
  await t.settle()
  await clickOn('the site')
  await clickOn('example.org/url')
  await until(async () => (await t.app.evaluate(() => globalThis.mtOpened.length)) === 2, 'both opened')
  assert.deepEqual(await opened(), [
    ['external', 'https://example.org/tex'],
    ['external', 'https://example.org/url']
  ])
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
