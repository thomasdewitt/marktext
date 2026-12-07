// Every item of the Format and Paragraph menus, clicked in the application
// menu: the document changes as the editor's command changes it (the unit
// tests in tests/editor/markdownCommands.test.js hold the full behaviour),
// a Paragraph item is ticked afterwards for what the caret is in, and one
// Undo takes the change back.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

let t
before(async () => {
  t = await startWith('')
})
after(() => t?.close())

/**
 * Open `text` with the selection it marks: | the caret, or «…| a selection
 * (« first).
 */
const openAt = async (text) => {
  const anchor = text.indexOf('«')
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  await t.openDocument(plain.replace('|', ''))
  await t.view(
    (view, [anchor, head]) => {
      view.focus()
      view.dispatch({ selection: { anchor, head } })
    },
    [anchor < 0 ? head : anchor, head]
  )
  await t.settle()
}

/** The document with the selection marked as `openAt` marks it. */
const marked = () =>
  t.view((view) => {
    const { doc, selection } = view.state
    const { anchor, head } = selection.main
    const text = doc.toString()
    if (anchor === head) return text.slice(0, head) + '|' + text.slice(head)
    // « at the anchor, | at the head; written for anchor before head.
    const [from, to] = anchor < head ? [anchor, head] : [head, anchor]
    const [first, second] = anchor < head ? ['«', '|'] : ['|', '«']
    return text.slice(0, from) + first + text.slice(from, to) + second + text.slice(to)
  })

const checked = (id) => t.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).checked, id)

const FORMATS = [
  ['strongMenuItem', 'a «bold| b', 'a **«bold|** b'],
  ['emphasisMenuItem', 'a «it| b', 'a *«it|* b'],
  ['underlineMenuItem', 'a «u| b', 'a <u>«u|</u> b'],
  ['superscriptMenuItem', 'x«2| b', 'x<sup>«2|</sup> b'],
  ['subscriptMenuItem', 'H«2|O', 'H<sub>«2|</sub>O'],
  ['highlightMenuItem', 'a «h| b', 'a <mark>«h|</mark> b'],
  ['inlineCodeMenuItem', 'a «c| b', 'a `«c|` b'],
  ['inlineMathMenuItem', 'a «x^2| b', 'a $«x^2|$ b'],
  ['strikeMenuItem', 'a «s| b', 'a ~~«s|~~ b']
]

for (const [id, before, formatted] of FORMATS) {
  test(`Format > ${id.replace('MenuItem', '')} formats the selection, ticks itself, and takes the format off again`, async () => {
    await openAt(before)
    await t.menu(id)
    assert.equal(await marked(), formatted)
    await until(() => checked(id), `${id} ticked`)
    await t.menu(id)
    assert.equal(await marked(), before)
  })
}

test('Format > Hyperlink and Image wrap the text, the caret waiting for the URL', async () => {
  await openAt('see «the paper| now')
  await t.menu('hyperlinkMenuItem')
  assert.equal(await marked(), 'see [the paper](|) now')
  await openAt('«alt|')
  await t.menu('imageMenuItem')
  assert.equal(await marked(), '![alt](|)')
})

test('Format > Clear Formatting clears every format but images from the selection', async () => {
  await openAt('«**a** *b* <u>c</u> [d](x) ![e](y.png)|')
  await t.menu('Clear Formatting')
  assert.equal(await marked(), '«a b c d ![e](y.png)|')
})

// [menu item, before, after, the item ticked afterwards (null: none to check)]
const PARAGRAPHS = [
  ['heading2MenuItem', 'Some te|xt', '## Some te|xt', 'heading2MenuItem'],
  ['heading1MenuItem', '### Ti|tle', '# Ti|tle', 'heading1MenuItem'],
  ['heading6MenuItem', 'Ti|tle', '###### Ti|tle', 'heading6MenuItem'],
  ['paragraphMenuItem', '## Ti|tle ##', 'Ti|tle', 'paragraphMenuItem'],
  ['upgradeHeadingMenuItem', '### a|', '## a|', 'heading2MenuItem'],
  ['degradeHeadingMenuItem', '###### a|', 'a|', 'paragraphMenuItem'],
  ['bulletListMenuItem', 'on|e', '- on|e', 'bulletListMenuItem'],
  ['orderListMenuItem', '- one\n- tw|o\n  - sub', '1. one\n2. tw|o\n   - sub', 'orderListMenuItem'],
  ['taskListMenuItem', '- one\n- tw|o', '- [ ] one\n- [ ] tw|o', 'taskListMenuItem'],
  ['looseListItemMenuItem', '- one\n- tw|o\n- three', '- one\n\n- tw|o\n\n- three', 'looseListItemMenuItem'],
  ['quoteBlockMenuItem', '«one\n\ntwo|', '> «one\n>\n> two|', 'quoteBlockMenuItem'],
  ['codeFencesMenuItem', 'let x| = 1', '```\nlet x| = 1\n```', 'codeFencesMenuItem'],
  ['mathBlockMenuItem', 'E = m|c^2', '$$\nE = m|c^2\n$$', 'mathBlockMenuItem'],
  ['htmlBlockMenuItem', 'some te|xt\nmore', '<div>\nsome text|\nmore\n</div>', 'htmlBlockMenuItem'],
  ['tableMenuItem', 'Te|xt', 'Text\n\n| | |  |\n| --- | --- |\n|  |  |', 'tableMenuItem'],
  ['horizontalLineMenuItem', 'one|\ntwo\n\nthree', 'one\ntwo\n\n---|\n\nthree', 'horizontalLineMenuItem'],
  ['frontMatterMenuItem', '# Ti|tle', '---\n|\n---\n# Title', 'frontMatterMenuItem']
]

for (const [id, before, changed, ticked] of PARAGRAPHS) {
  test(`Paragraph > ${id.replace('MenuItem', '')}: ${JSON.stringify(before)}`, async () => {
    await openAt(before)
    await t.menu(id)
    assert.equal(await marked(), changed)
    await until(() => checked(ticked), `${ticked} ticked`)
    await t.menu('Undo')
    assert.equal(await t.markdown(), before.replace('«', '').replace('|', ''))
  })
}

test('the Paragraph menu ticks only what the caret is in: a task in a quote', async () => {
  await openAt('> - [ ] ta|sk')
  await until(() => checked('taskListMenuItem'), 'task list ticked')
  assert.equal(await checked('quoteBlockMenuItem'), true)
  assert.equal(await checked('bulletListMenuItem'), false)
  assert.equal(await checked('heading1MenuItem'), false)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
