// Pairs while typing, in the real editor: brackets and the markers of the
// file's language, in a Markdown note and in a LaTeX document.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, until } from '../harness.mjs'

let t

// The document with `|` where the caret is.
const withCaret = () =>
  t.view((view) => {
    const text = view.state.doc.toString()
    const at = view.state.selection.main.head
    return text.slice(0, at) + '|' + text.slice(at)
  })
const startWith = async (text) => {
  await t.setDocument(text)
  await t.settle()
}
const openFile = async (name) => {
  await t.win.evaluate((file) => window.electron.ipcRenderer.send('mt::open-file', file, {}), `${t.workspace}/${name}`)
  await until(() => t.store('editor', (s, name) => s.currentFile.filename === name, name), `${name} in front`)
  await until(() => t.win.evaluate(() => !!document.activeElement?.closest('.text-editor')), 'editor focused')
  await t.settle()
}

before(async () => {
  t = await startApp({
    open: ['pairs.md'],
    files: { 'pairs.md': 'Start.\n', 'pairs.tex': '\\documentclass{article}\n\\begin{document}\nStart.\n\\end{document}\n' },
    project: false
  })
})
after(() => t?.close())

test('Markdown: brackets, $ and _ are paired, and a typed closing half goes over the paired one', async () => {
  await startWith('')
  await t.type('(a) [b] ')
  assert.equal(await withCaret(), '(a) [b] |')
  await t.type('$x')
  assert.equal(await withCaret(), '(a) [b] $x|$')
  await t.type('$ _it_ snake_case')
  assert.equal(await withCaret(), '(a) [b] $x$ _it_ snake_case|')
})

test('Markdown: no pair of markers inside code or math, nor in front of a word', async () => {
  await startWith('`code ` and $a$ word')
  await t.caretAfter('`code ')
  await t.type('_')
  await t.caretAfter('$a')
  await t.type(' _')
  await t.caretAfter('and $a _$ ')
  await t.type('(')
  assert.equal(await withCaret(), '`code _` and $a _$ (|word')
})

test('Backspace between the halves of an empty pair removes both', async () => {
  await startWith('')
  await t.type('(')
  assert.equal(await withCaret(), '(|)')
  await t.press('Backspace')
  assert.equal(await withCaret(), '|')
  await t.type('a $')
  await t.press('Backspace')
  assert.equal(await withCaret(), 'a |')
})

test('source mode pairs the same way', async () => {
  await startWith('')
  await t.store('preferences', (s) => s.SET_MODE({ type: 'sourceCode', checked: true }))
  await t.settle()
  await t.type('[x](y) $z$')
  assert.equal(await withCaret(), '[x](y) $z$|')
  await t.store('preferences', (s) => s.SET_MODE({ type: 'sourceCode', checked: false }))
  await t.settle()
})

test('with the preferences off nothing is paired', async () => {
  await startWith('')
  await t.store('preferences', (s) => {
    s.autoPairBracket = false
    s.autoPairMarkdownSyntax = false
  })
  await t.settle()
  await t.type('( $ _')
  assert.equal(await withCaret(), '( $ _|')
  await t.store('preferences', (s) => {
    s.autoPairBracket = true
    s.autoPairMarkdownSyntax = true
  })
  await t.settle()
})

test('LaTeX: braces and $ are paired, _ is not, and $ inside a formula closes it', async () => {
  await openFile('pairs.tex')
  await t.caretAtEndOf('Start.')
  await t.type(' \\emph{a} $x_i + y')
  assert.equal((await withCaret()).split('\n')[2], 'Start. \\emph{a} $x_i + y|$')
  await t.type('$ and a_')
  assert.equal((await withCaret()).split('\n')[2], 'Start. \\emph{a} $x_i + y$ and a_|')
  // Inside a formula a `$` ends it, so it gets no partner.
  await t.caretAfter('$x_i +')
  await t.type('$')
  assert.equal((await withCaret()).split('\n')[2], 'Start. \\emph{a} $x_i +$| y$ and a_')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
