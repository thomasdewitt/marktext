// Breaking a line inside inline formatting: the format stays a format on both
// sides instead of leaving one of its markers behind.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'

let t
before(async () => {
  t = await startWith('\n')
})
after(() => t?.close())

// Open `markdown`, click at the right edge of `word` and press Enter.
const enterAfter = async (markdown, word) => {
  await t.openDocument(markdown)
  await t.clickOn(word, { at: 1 })
  await t.press('Enter')
  return t.markdown()
}

for (const [markdown, word, expected] of [
  ['some **bold text** here\n', 'bo', 'some **bo**\n\n**ld text** here\n'],
  ['some *ital text* here\n', 'it', 'some *it*\n\n*al text* here\n'],
  ['some ~~struck text~~ here\n', 'str', 'some ~~str~~\n\n~~uck text~~ here\n'],
  ['some `code text` here\n', 'co', 'some `co`\n\n`de text` here\n'],
  ['some <u>under line</u> here\n', 'und', 'some <u>und</u>\n\n<u>er line</u> here\n'],
  ['see [link text](http://a.b) here\n', 'li', 'see [li](http://a.b)\n\n[nk text](http://a.b) here\n'],
  ['- some **bold text** here\n', 'bo', '- some **bo**\n- **ld text** here\n'],
  ['- [ ] some **bold text** here\n', 'bo', '- [ ] some **bo**\n- [ ] **ld text** here\n'],
  ['## head **bold text** here\n', 'bo', '## head **bo**\n\n## **ld text** here\n']
]) {
  test(`Enter inside a format closes it and opens it again: ${markdown.trim()}`, async () => {
    assert.equal(await enterAfter(markdown, word), expected)
  })
}

test('Enter inside inline math makes two formulas', async () => {
  await t.openDocument('some $a+b$ here\n')
  await t.clickOn('here', { at: 0 })
  for (let i = 0; i < 4; i++) await t.press('ArrowLeft')
  assert.deepEqual(await t.caret(), { caret: 'some $a|+b$ here' })
  await t.press('Enter')
  assert.equal(await t.markdown(), 'some $a$\n\n$+b$ here\n')
})

test('what is typed after the break has the format, and one undo takes the break back', async () => {
  assert.equal(await enterAfter('some **bold text** here\n', 'bo'), 'some **bo**\n\n**ld text** here\n')
  assert.deepEqual(await t.caret(), { caret: '**|ld text** here' })
  await t.type('X')
  assert.equal(await t.markdown(), 'some **bo**\n\n**Xld text** here\n')
  await t.menu('Undo')
  await t.menu('Undo')
  assert.equal(await t.markdown(), 'some **bold text** here\n')
})

test('Enter at a space inside a format keeps the markers against the words', async () => {
  assert.equal(await enterAfter('some **bold text** here\n', 'bold'), 'some **bold**\n\n**text** here\n')
})

test('Enter in a heading after inline math leaves the formula alone', async () => {
  assert.equal(
    await enterAfter('# head $x^2$ and **bold text** words\n', 'bo'),
    '# head $x^2$ and **bo**\n\n# **ld text** words\n'
  )
  assert.deepEqual(await t.caret(), { caret: '# **|ld text** words' })
})

test('text between single tildes is struck through, as it is in an export', async () => {
  await t.openDocument('')
  await t.editor().click()
  await t.win.keyboard.type('x ~one~ y and ~~two~~ z', { delay: 10 })
  assert.equal(await t.markdown(), 'x ~one~ y and ~~two~~ z')
  const struck = await t.win.evaluate(() =>
    [...document.querySelectorAll('.text-editor .cm-content .mt-strike')].map((el) => el.textContent)
  )
  assert.deepEqual(struck.join('|').replace(/~/g, ''), 'one|two')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
