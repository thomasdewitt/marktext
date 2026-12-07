// A task item's `[ ]` is drawn as a checkbox. Clicking it ticks or unticks
// that one item in the source, wherever the item sits, as one undo step,
// without moving the caret or the selection.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const DOCUMENT = '- [ ] one\n- [x] two\n  - [ ] nested\n\n> - [ ] quoted\n\n1. [X] ordered\n'

let t
let win
before(async () => {
  t = await startWith('')
  win = t.win
})
after(() => t?.close())

const boxes = () => win.locator('.text-editor .mt-task input')
const ticks = () => win.evaluate(() => [...document.querySelectorAll('.text-editor .mt-task input')].map((box) => box.checked))
/** Where the selection's ends are. */
const selection = () => t.view((view) => ({ anchor: view.state.selection.main.anchor, head: view.state.selection.main.head }))
const click = async (index) => {
  await boxes().nth(index).click()
  await t.settle()
}

test('each task has a checkbox, ticked as its source is', async () => {
  await t.openDocument(DOCUMENT)
  assert.deepEqual(await ticks(), [false, true, false, false, true])
})

test('clicking a box ticks or unticks its own item, and nothing else changes', async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAtEndOf('two')
  const caret = await selection()
  await click(0)
  assert.equal(await t.markdown(), DOCUMENT.replace('- [ ] one', '- [x] one'))
  await click(1)
  assert.equal(await t.markdown(), DOCUMENT.replace('- [ ] one', '- [x] one').replace('- [x] two', '- [ ] two'))
  assert.deepEqual(await ticks(), [true, false, false, false, true])
  assert.deepEqual(await selection(), caret)
  assert.equal(await t.isSaved(), false)
})

test('a nested, a quoted and an ordered task tick the same way', async () => {
  await t.openDocument(DOCUMENT)
  await click(2)
  await click(3)
  await click(4)
  assert.equal(
    await t.markdown(),
    '- [ ] one\n- [x] two\n  - [x] nested\n\n> - [x] quoted\n\n1. [ ] ordered\n'
  )
})

test('one Undo takes back one click', async () => {
  await t.openDocument(DOCUMENT)
  await click(0)
  await click(3)
  await t.menu('Undo')
  assert.equal(await t.markdown(), DOCUMENT.replace('- [ ] one', '- [x] one'))
  await until(async () => (await ticks())[3] === false, 'the quoted box unticked again')
  await t.menu('Undo')
  assert.equal(await t.markdown(), DOCUMENT)
})

test('a selection stays as it was when a box is clicked', async () => {
  await t.openDocument(DOCUMENT)
  await t.select('nested')
  const selected = await selection()
  await click(0)
  assert.deepEqual(await selection(), selected)
  assert.deepEqual(await t.caret(), { anchor: '  - [ ] |nested', focus: '  - [ ] nested|', selected: 'nested' })
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
