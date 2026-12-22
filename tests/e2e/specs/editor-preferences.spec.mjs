// The preferences that shape the text itself: how wide the column is, how big
// source is drawn, and how far the Tab key indents. And source code mode's
// line numbers.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startApp } from '../harness.mjs'

const look = (t) =>
  t.win.evaluate(() => {
    const content = document.querySelector('.text-editor .cm-content')
    const style = getComputedStyle(content)
    return { maxWidth: style.maxWidth, tabSize: style.tabSize, fontSize: style.fontSize }
  })

test('line width, code font size and tab width are the preferences', async () => {
  const t = await startApp({
    project: false,
    files: { 'notes.txt': 'first\n' },
    open: ['notes.txt'],
    preferences: { editorLineWidth: '400px', codeFontSize: 20, tabSize: 2, sourceCodeModeEnabled: true }
  })
  try {
    // 400px of text and 24px of padding on each side; source code mode draws in the code font.
    assert.deepEqual(await look(t), { maxWidth: '448px', tabSize: '2', fontSize: '20px' })

    await t.caretAtEndOf('first')
    await t.win.keyboard.press('Home')
    await t.win.keyboard.press('Tab')
    assert.equal(await t.markdown(), '  first\n')
    assert.deepEqual(t.errors(), [])
  } finally {
    await t.close()
  }
})

test('with no line width set, the column is the theme\'s', async () => {
  const t = await startApp({
    project: false,
    files: { 'notes.txt': 'first\n' },
    open: ['notes.txt'],
    preferences: { sourceCodeModeEnabled: true }
  })
  try {
    assert.deepEqual(await look(t), { maxWidth: '750px', tabSize: '4', fontSize: '14px' })
  } finally {
    await t.close()
  }
})

test('source code mode numbers the lines, in every kind of file, and the formatted view does not', async () => {
  const t = await startApp({
    project: false,
    files: { 'post.md': '# Title\n\nText.\n', 'notes.txt': 'first\nsecond' },
    open: ['notes.txt', 'post.md']
  })
  const numbers = () =>
    t.win.evaluate(() =>
      [...document.querySelectorAll('.text-editor .cm-lineNumbers .cm-gutterElement')]
        .filter((element) => element.style.visibility !== 'hidden')
        .map((element) => element.textContent)
    )
  const sourceMode = async (on) => {
    await t.store('preferences', (s, checked) => s.SET_MODE({ type: 'sourceCode', checked }), on)
    await t.settle()
  }
  const front = async (name) => {
    await t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.filename === name)), name)
    await t.settle()
  }
  try {
    await front('post.md')
    assert.deepEqual(await numbers(), [])
    await sourceMode(true)
    assert.deepEqual(await numbers(), ['1', '2', '3', '4'])
    await front('notes.txt')
    assert.deepEqual(await numbers(), ['1', '2'])
    await sourceMode(false)
    assert.deepEqual(await numbers(), [])
    assert.deepEqual(t.errors(), [])
  } finally {
    await t.close()
  }
})
