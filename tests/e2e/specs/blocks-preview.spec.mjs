import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startApp } from '../harness.mjs'

const DOCUMENT = `---
title: Previews
---

First paragraph.

$$
a^2 + b^2 = c^2
$$

Second paragraph.

\`\`\`mermaid
graph TD
  A --> B
\`\`\`

Last paragraph.
`

let t
let win
before(async () => {
  t = await startApp({ open: ['previews.md'], files: { 'previews.md': DOCUMENT } })
  win = t.win
})
after(() => t?.close())

/** The text a CSS pseudo-element of the active block shows. */
const label = (selector, pseudo) =>
  win.evaluate(([sel, which]) => JSON.parse(getComputedStyle(document.querySelector(sel), which).content), [selector, pseudo])

test('the labels around an active block are its markdown delimiters', async () => {
  await win.locator('pre.ag-front-matter .ag-code-content').click()
  await win.waitForSelector('pre.ag-front-matter.ag-active')
  assert.equal(await label('pre.ag-front-matter', '::before'), '---')
  assert.equal(await label('pre.ag-front-matter', '::after'), '---')

  await win.locator('figure[data-role=MULTIPLEMATH] .ag-container-preview').click()
  await win.waitForSelector('pre.ag-multiple-math.ag-active')
  assert.equal(await label('pre.ag-multiple-math', '::before'), '$$')
  assert.equal(await label('pre.ag-multiple-math', '::after'), '$$')

  await win.locator('pre.ag-fence-code .ag-code-content').click()
  await win.waitForSelector('pre.ag-fence-code.ag-active')
  assert.equal(await label('pre.ag-fence-code', '::before'), '```')
  assert.equal(await label('pre.ag-fence-code', '::after'), '```')
})

// Diagram previews were removed: a mermaid fence is a code block like any other.
test('a mermaid fence is an ordinary code block, edited and written back as text', async () => {
  assert.equal(await win.locator('figure[data-role=MERMAID]').count(), 0)
  assert.equal(await win.locator('pre.ag-fence-code[data-role=fencecode]').count(), 1)
  assert.match(await t.markdown(), /```mermaid\ngraph TD\n {2}A --> B\n```/)

  await win.locator('pre.ag-fence-code .ag-code-content').click()
  await t.press('ArrowDown')
  await t.press('End')
  await t.type(' --> C')
  assert.match(await t.markdown(), /```mermaid\ngraph TD\n {2}A --> B --> C\n```/)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
