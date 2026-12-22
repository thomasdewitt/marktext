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
const front = async (name) => {
  await t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.filename === name)), name)
  await t.settle()
}
before(async () => {
  t = await startApp({ files: { 'find.md': DOCUMENT, 'other.md': 'One banana, two bananas.\n' }, open: ['other.md', 'find.md'] })
  win = t.win
  await front('find.md')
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
const closeBar = () => win.locator('.search-bar .close-search').click()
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
  await closeBar()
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
  await closeBar()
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
  await closeBar()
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
  await closeBar()
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})

test('stepping to a match, down or up, brings it to the middle of the view', async () => {
  await t.view((view) => {
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
  })
  await openFindBar()
  await field().fill('banana')
  // How far down the view the selected match is: 0 at the top, 1 at the bottom.
  const place = async () => {
    await t.settle()
    return win.evaluate(() => {
      const match = document.querySelector('.text-editor .cm-searchMatch-selected').getBoundingClientRect()
      const view = document.querySelector('.text-editor .cm-scroller').getBoundingClientRect()
      return ((match.top + match.bottom) / 2 - view.top) / view.height
    })
  }
  const isMiddle = (at) => assert.ok(at > 0.4 && at < 0.6, `the match is ${at} of the way down`)
  // To the middle of the document, so that there is text to scroll to on both sides.
  for (let number = 1; number <= 30; number++) {
    await win.keyboard.press('Enter')
    await until(async () => (await counter()) === `${number} / 60`, `match ${number}`)
  }
  isMiddle(await place())
  for (let number = 29; number >= 20; number--) {
    await win.locator('.search-bar .search .button.right').click()
    await until(async () => (await counter()) === `${number} / 60`, `back to match ${number}`)
  }
  isMiddle(await place())
  await closeBar()
})

test('only the × closes the bar: Escape, clicks, typing and another tab leave it, and its count keeps up', async () => {
  const bar = win.locator('.search-bar')
  const countIs = (matches) => until(async () => (await counter()).endsWith(`/ ${matches}`), `${matches} matches counted`)
  await t.editor().click()
  await openFindBar()
  await field().fill('banana')
  await countIs(60)
  await win.keyboard.press('Escape')
  await t.caretAtEndOf('zebra.')
  await t.settle()
  assert.ok(await bar.isVisible(), 'open after Escape and a click in the text')

  await t.type(' banana')
  await countIs(61)
  await front('other.md')
  await countIs(2)
  assert.equal(await field().inputValue(), 'banana')
  assert.equal(await win.locator(MATCHES).count(), 2)

  await closeBar()
  assert.ok(!(await bar.isVisible()))
  assert.equal(await win.locator(MATCHES).count(), 0)
  await front('find.md')
  assert.equal(await win.locator(MATCHES).count(), 0, 'no marks left in the tab the search began in')
  assert.deepEqual(t.errors(), [])
})
