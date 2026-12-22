// Replace in the find bar (Edit > Replace): Replace All, as one undo step,
// with and without the bar's case, whole-word and regular-expression
// switches, and Replace, one match at a time.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const DOCUMENT = 'A cat and a Cat and a cat.\n\nA catalog of cats.\n'

let t
let win
before(async () => {
  t = await startWith('')
  win = t.win
})
after(() => t?.close())

/** Open the replace bar on `markdown`, with every switch off, and search for `search`. */
const replaceIn = async (markdown, search, replacement, switches = []) => {
  await t.openDocument(markdown)
  await t.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-edit-action', 'replace')
  )
  await until(() => win.evaluate(() => document.activeElement?.closest('.search-bar') !== null), 'find field focused')
  for (const name of ['is-case-sensitive', 'is-whole-word', 'is-regex']) {
    const on = await win.locator(`.search-bar .${name}`).evaluate((element) => element.classList.contains('active'))
    if (on !== switches.includes(name)) await win.locator(`.search-bar .${name}`).click()
  }
  await win.locator('.search-bar .search input').fill(search)
  await win.locator('.search-bar .replace input').fill(replacement)
  await t.settle()
}
const replaceAll = async () => {
  await win.locator('.search-bar .replace .button.right').click()
  await t.settle()
}
const replaceOne = async () => {
  await win.locator('.search-bar .replace .button:not(.right)').click()
  await t.settle()
}
const closeBar = async () => {
  await win.locator('.search-bar .close-search').click()
  await t.settle()
}

test('Replace All replaces every match, whatever its case, and one Undo takes it all back', async () => {
  await replaceIn(DOCUMENT, 'cat', 'dog')
  await replaceAll()
  assert.equal(await t.markdown(), 'A dog and a dog and a dog.\n\nA dogalog of dogs.\n')
  await closeBar()
  await t.menu('Undo')
  assert.equal(await t.markdown(), DOCUMENT)
})

test('with Match Case and Whole Word on, Replace All leaves Cat, catalog and cats', async () => {
  await replaceIn(DOCUMENT, 'cat', 'dog', ['is-case-sensitive', 'is-whole-word'])
  await replaceAll()
  assert.equal(await t.markdown(), 'A dog and a Cat and a dog.\n\nA catalog of cats.\n')
  await closeBar()
})

test('a regular expression replaces with its groups', async () => {
  await replaceIn('one=1, two=2\n', '(\\w+)=(\\d)', '$2:$1', ['is-regex'])
  await replaceAll()
  assert.equal(await t.markdown(), '1:one, 2:two\n')
  await closeBar()
})

test('Replace replaces one match, then the next', async () => {
  await replaceIn(DOCUMENT, 'cat', 'dog', ['is-case-sensitive', 'is-whole-word'])
  await replaceOne()
  const once = await t.markdown()
  assert.equal(once, 'A dog and a Cat and a cat.\n\nA catalog of cats.\n')
  await replaceOne()
  assert.equal(await t.markdown(), 'A dog and a Cat and a dog.\n\nA catalog of cats.\n')
  await closeBar()
})

test('replacing in a table or a list item keeps the block whole', async () => {
  const markdown = '| a | cat |\n| --- | --- |\n| cat | b |\n\n- [ ] feed the cat\n'
  await replaceIn(markdown, 'cat', 'dog')
  await replaceAll()
  assert.equal(await t.markdown(), markdown.replaceAll('cat', 'dog'))
  await closeBar()
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
