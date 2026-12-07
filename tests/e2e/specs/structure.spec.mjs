// Structural editing with the keyboard: Enter, Backspace, Delete, Tab and the
// arrow keys in and between paragraphs, headings and lists, and Undo/Redo
// after them.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { SHORTCUT_MODIFIER, startApp } from '../harness.mjs'

let t
before(async () => {
  // No project folder: a new tab is then a plain untitled document.
  t = await startApp({ project: false })
})
after(() => t?.close())

/** Replace the open tab with a new untitled one holding `markdown`. */
const openDoc = async (markdown) => {
  await t.store(
    'editor',
    (s, md) => {
      const old = s.tabs.slice()
      s.NEW_UNTITLED_TAB({ markdown: md, selected: true })
      setTimeout(() => old.forEach((tab) => s.FORCE_CLOSE_TAB(tab)), 50)
    },
    markdown
  )
  // The old tab is gone and the editor shows the new document.
  await t.win.waitForFunction((expected) => {
    const content = document.querySelector('.text-editor .cm-content')
    return document.querySelectorAll('.tabs-container li').length <= 1 && content?.cmTile.root.view.state.doc.toString() === expected
  }, markdown)
  await t.settle()
}

/** Put the caret in the first line holding `text`, `offset` characters in (at its end when null). */
const caretIn = async (text, offset = null) => {
  await t.view(
    (view, [text, offset]) => {
      const at = view.state.doc.toString().indexOf(text)
      if (at < 0) throw new Error(`No line holds "${text}"`)
      const line = view.state.doc.lineAt(at)
      view.dispatch({ selection: { anchor: offset === null ? line.to : line.from + offset }, scrollIntoView: true })
      view.focus()
    },
    [text, offset]
  )
  await t.settle()
}

/** The line of the caret, with `|` at the caret. */
const caret = () =>
  t.view((view) => {
    const { head } = view.state.selection.main
    const line = view.state.doc.lineAt(head)
    return line.text.slice(0, head - line.from) + '|' + line.text.slice(head - line.from)
  })

const press = async (...keys) => {
  for (const key of keys) {
    await t.press(key)
  }
}

const type = (text) => t.type(text, { delay: 15 })

// Undo and redo are application shortcuts, handled in the main process, so
// they have to arrive through Electron's input pipeline.
const chord = async (modifiers) => {
  await t.app.evaluate(({ BrowserWindow }, mods) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: mods })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: mods })
  }, modifiers)
  await t.settle()
}
const undo = () => chord([SHORTCUT_MODIFIER])
const redo = () => chord([SHORTCUT_MODIFIER, 'shift'])

const isSaved = () => t.store('editor', (s) => s.currentFile.isSaved)

// --- Edits the key handlers make themselves reach the document --------------

test('Backspace at the start of a paragraph changes the document that would be saved', async () => {
  await openDoc('alpha\n\nbeta\n')
  await caretIn('beta', 0)
  await press('Backspace')
  assert.equal(await t.markdown(), 'alpha\nbeta\n')
  assert.equal(await isSaved(), false)
})

test('Delete at the end of a paragraph changes the document that would be saved', async () => {
  await openDoc('alpha\n\nbeta\n')
  await caretIn('alpha')
  await press('Delete')
  assert.equal(await t.markdown(), 'alpha\nbeta\n')
  assert.equal(await isSaved(), false)
})

test('indenting a list item with Tab changes the document that would be saved', async () => {
  await openDoc('- one\n- two\n')
  await caretIn('two')
  await press('Tab')
  assert.equal(await t.markdown(), '- one\n  - two\n')
  assert.equal(await isSaved(), false)
})

// --- Undo and redo ----------------------------------------------------------

test('undo after typing and Enter takes back the Enter, not the typing', async () => {
  await openDoc('alpha\n')
  await caretIn('alpha')
  await type(' more words')
  await press('Enter')
  await undo()
  assert.equal(await t.markdown(), 'alpha more words\n')
  assert.equal(await caret(), 'alpha more words|')
})

test('undo puts the caret back where the edit was made', async () => {
  await openDoc('alpha beta\n\ngamma\n')
  await caretIn('alpha beta', 5)
  await press('Enter')
  await undo()
  assert.equal(await t.markdown(), 'alpha beta\n\ngamma\n')
  assert.equal(await caret(), 'alpha| beta')
})

test('moving the caret is not an undo step', async () => {
  await openDoc('alpha beta\n\ngamma\n')
  await caretIn('alpha beta', 5)
  await press('Enter', 'ArrowDown', 'ArrowUp', 'ArrowUp')
  await undo()
  assert.equal(await t.markdown(), 'alpha beta\n\ngamma\n')
})

test('redo still works after moving the caret', async () => {
  await openDoc('alpha beta\n')
  await caretIn('alpha beta', 5)
  await press('Enter')
  await undo()
  await press('ArrowLeft')
  await redo()
  assert.equal(await t.markdown(), 'alpha\n\n beta\n')
})

test('undo after typing over the whole document restores it', async () => {
  await openDoc('# T\n\n- a\n- b\n\n> q\n')
  await caretIn('q')
  await press('ControlOrMeta+a')
  await type('new')
  assert.equal(await t.markdown(), 'new')
  await undo()
  assert.equal(await t.markdown(), '# T\n\n- a\n- b\n\n> q\n')
  assert.deepEqual(t.errors(), [])
})

// --- Enter in a heading -----------------------------------------------------

test('Enter in the middle of a heading leaves the caret in the text of the new heading', async () => {
  await openDoc('# Title here\n\ngamma\n')
  await caretIn('Title here', 7)
  await press('Enter')
  assert.equal(await caret(), '# |here')
  await type('X')
  assert.equal(await t.markdown(), '# Title\n\n# Xhere\n\ngamma\n')
})

test('Enter at the start of the heading text moves the heading down', async () => {
  await openDoc('# Title here\n\ngamma\n')
  await caretIn('Title here', 2)
  await press('Enter')
  assert.equal(await caret(), '# |Title here')
  assert.equal(await t.markdown(), '\n# Title here\n\ngamma\n')
  await undo()
  assert.equal(await t.markdown(), '# Title here\n\ngamma\n')
})

// --- Enter in nested lists --------------------------------------------------

test('Enter on an empty item of a nested ordered list moves it out one level', async () => {
  await openDoc('- one\n  1. sub a\n  2. sub b\n- two\n')
  await caretIn('sub b')
  await press('Enter', 'Enter')
  await type('x')
  assert.equal(await t.markdown(), '- one\n  1. sub a\n  2. sub b\n- x\n- two\n')
})

test('Enter on an empty item nested under a task moves out as a task', async () => {
  await openDoc('- [ ] task\n  - note\n- [ ] other\n')
  await caretIn('note')
  await press('Enter', 'Enter')
  await type('X')
  assert.equal(await t.markdown(), '- [ ] task\n  - note\n- [ ] X\n- [ ] other\n')
  assert.deepEqual(t.errors(), [])
})

test('Enter on an emptied ordered item keeps its sublist', async () => {
  await openDoc('1. one\n2. two\n   1. sub a\n   2. sub b\n3. three\n')
  await caretIn('two')
  await press('Backspace', 'Backspace', 'Backspace', 'Enter')
  assert.match(await t.markdown(), /sub a\n.*sub b/)
})

test('Enter at the end of the second paragraph of an item starts a third paragraph in it', async () => {
  await openDoc('- one\n\n  second\n\n- three\n')
  await caretIn('second')
  await press('Enter')
  await type('X')
  assert.equal(await t.markdown(), '- one\n\n  second\n\n  X\n\n- three\n')
})

// --- Shift+Tab --------------------------------------------------------------

test('Shift+Tab on a top-level list item does not indent it', async () => {
  await openDoc('- one\n- two\n- three\n')
  await caretIn('two')
  await press('Shift+Tab')
  await type('X')
  assert.equal(await t.markdown(), '- one\n- twoX\n- three\n')
})

test('Shift+Tab in a paragraph inserts nothing', async () => {
  await openDoc('alpha beta\n')
  await caretIn('alpha beta', 0)
  await press('Shift+Tab')
  await type('X')
  assert.equal(await t.markdown(), 'Xalpha beta\n')
})

test('Shift+Tab in a code block unindents the line of the caret', async () => {
  await openDoc('p\n\n```js\nif (a) {\n    b()\n}\n```\n')
  await caretIn('b()')
  await press('Shift+Tab')
  await type('X')
  assert.match(await t.markdown(), /^p\n\n```js\nif \(a\) \{\n {0,2}b\(\)X\n\}\n```\n$/)
})

// --- Found by random editing sessions (fuzz-actions.spec.mjs) -----------------

/** Select from the start of `from` to the start of `to`, as a drag would. */
const selectRange = (from, to) =>
  t.view(
    (view, [from, to]) => {
      const text = view.state.doc.toString()
      view.dispatch({ selection: { anchor: text.indexOf(from), head: text.indexOf(to) } })
      view.focus()
    },
    [from, to]
  )

test('typing over a selection from a paragraph into a list replaces the selection', async () => {
  await openDoc('first para\n\nmiddle\n\n- item one\n- item two\n')
  await selectRange('para', 'one')
  await type('X')
  assert.equal(await t.markdown(), 'first Xone\n- item two\n')
  assert.equal(await caret(), 'first X|one')
  assert.deepEqual(t.errors(), [])
})

test('Backspace over a selection from a paragraph into a list deletes it, as one undo step', async () => {
  await openDoc('first para\n\nmiddle\n\n- item one\n- item two\n')
  await selectRange('para', 'one')
  await press('Backspace')
  assert.equal(await t.markdown(), 'first one\n- item two\n')
  await undo()
  assert.equal(await t.markdown(), 'first para\n\nmiddle\n\n- item one\n- item two\n')
  assert.deepEqual(t.errors(), [])
})

test('Redo with nothing to redo, and the caret outside the editor, does nothing', async () => {
  await openDoc('only text\n')
  await t.win.evaluate(() => {
    document.activeElement.blur()
    document.getSelection().removeAllRanges()
  })
  await redo()
  await t.settle()
  assert.equal(await t.markdown(), 'only text\n')
  assert.deepEqual(t.errors(), [])
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
