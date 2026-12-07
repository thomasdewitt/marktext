// The find bar (Cmd/Ctrl+F) on a document long enough for a search of every
// keystroke to show: typing a phrase runs one search, the counter follows the
// search, and the counter never lies over the text being typed.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, until } from '../harness.mjs'

// Many paragraphs full of the letter "a", and one phrase that occurs once.
const FILLER = Array.from(
  { length: 60 },
  (_, i) => `Paragraph ${i + 1} has a banana, an apple and a pear, as any pantry may.`
)
const DOCUMENT = [...FILLER.slice(0, 40), 'Here stands an unusual zebra.', ...FILLER.slice(40)].join('\n\n') + '\n'

let t
let win
before(async () => {
  t = await startApp({ files: { 'find.md': DOCUMENT }, open: ['find.md'] })
  win = t.win
})
after(() => t?.close())

// What the Find menu item or its shortcut sends to the window.
const openFindBar = async () => {
  await t.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-edit-action', 'find')
  )
  await until(
    () => win.evaluate(() => document.activeElement?.closest('.search-bar') !== null),
    'find field focused'
  )
}
const field = () => win.locator('.search-bar input').first()
const counter = async () => (await win.locator('.search-bar .search-result').textContent()).trim()
const MATCHES = '.text-editor .cm-searchMatch'

test('typing a phrase searches once, for the phrase, not for each prefix of it', async () => {
  await t.editor().click()
  await openFindBar()
  // The most matches the document ever showed at once while typing.
  await win.evaluate((selector) => {
    window.__mostMatches = 0
    new MutationObserver(() => {
      window.__mostMatches = Math.max(window.__mostMatches, document.querySelectorAll(selector).length)
    }).observe(document.querySelector('.text-editor .cm-content'), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    })
  }, MATCHES)

  // Each letter as an edit of the field, back to back as a quick typist's: a keystroke
  // at a time from the test can come slower than the pause the search waits for.
  await field().evaluate((input, text) => {
    for (const letter of text) {
      input.value += letter
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: letter, inputType: 'insertText' }))
    }
  }, 'an unusual zebra')
  await until(async () => (await counter()) === '1 / 1', 'the one match counted')
  assert.equal(await win.locator(MATCHES).count(), 1)
  // "a" alone matches hundreds of places; none of them was ever marked.
  assert.equal(await win.evaluate(() => window.__mostMatches), 1)
  await win.keyboard.press('Escape')
})

test('Enter straight after typing goes to the first match after the caret, then on to the next', async () => {
  await t.view((view) => {
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
  })
  await openFindBar()
  await field().pressSequentially('banana')
  await win.keyboard.press('Enter') // before the pause that would start the search
  await until(async () => (await counter()) === '1 / 60', 'first match')
  await win.keyboard.press('Enter')
  await until(async () => (await counter()) === '2 / 60', 'second match')
  await win.keyboard.press('Escape')
})

// Where on screen `word` is, once its line is scrolled into view.
const centreOfWord = (word) =>
  t.view((view, word) => {
    const at = view.state.doc.toString().indexOf(word)
    const from = view.coordsAtPos(at, 1)
    const to = view.coordsAtPos(at + word.length, -1)
    return from && to ? { x: (from.left + to.right) / 2, y: (from.top + from.bottom) / 2 } : null
  }, word)

test('selected text opens the find bar already searched for', async () => {
  // Closing the find bar in the test before scrolls the editor a moment later.
  await t.settle()
  // Scrolled into view first, then measured where the scroll left it.
  await t.caretAfter('zebra')
  await t.settle()
  const { x, y } = await centreOfWord('zebra')
  await win.mouse.dblclick(x, y)
  await until(
    async () => (await win.evaluate(() => String(document.getSelection()))).trim() === 'zebra',
    'the word is selected'
  )
  await t.settle() // the editor reports a selection a moment after the click

  await openFindBar()
  await until(async () => (await field().inputValue()) === 'zebra', 'field holds the selection')
  await until(async () => (await counter()) === '1 / 1', 'selection counted')
  // And the count stays once everything has settled.
  await win.waitForTimeout(600)
  assert.equal(await counter(), '1 / 1')
  await win.keyboard.press('Escape')
})

test('a key released in the editor as the focus leaves it raises no error', async () => {
  // Cmd/Ctrl+F does this: the F key comes up in the editor, and before the
  // editor's deferred handler for it runs, the focus is in the find field.
  await t.editor().click()
  await t.settle()
  await win.evaluate(() => {
    const inEditor = document.querySelector('.text-editor .cm-content')
    inEditor.dispatchEvent(new KeyboardEvent('keyup', { key: 'f', bubbles: true }))
    const elsewhere = document.createElement('input')
    elsewhere.id = 'focus-thief'
    document.body.appendChild(elsewhere)
    elsewhere.focus()
  })
  await win.waitForTimeout(300)
  await win.evaluate(() => document.querySelector('#focus-thief').remove())
  assert.deepEqual(t.errors(), [])
})

test('the counter sits beside a long search phrase, not on top of it', async () => {
  await t.editor().click()
  await openFindBar()
  await field().pressSequentially('a phrase much longer than the field has room for, typed to its end')
  await until(async () => (await counter()) === '0 / 0', 'counted')
  const input = await field().boundingBox()
  const controls = await win.locator('.search-bar .input-wrapper .controls').boundingBox()
  assert.ok(
    input.x + input.width <= controls.x + 1,
    `field ends at ${input.x + input.width}, counter starts at ${controls.x}`
  )
  await win.keyboard.press('Escape')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
