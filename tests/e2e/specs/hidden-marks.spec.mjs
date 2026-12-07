// Markup hidden where the selection is not (languages/markdown/decorations.js,
// HIDE_MARKS): a paragraph reads as text, and the marks of a span come back
// when an end of the selection is inside or beside it; a link's target comes
// back only when an end is in or beside the target; a heading's #s come back
// on the caret's line. The LaTeX layer does the same with its commands. MT_E2E_SHOTS
// keeps pictures of each state.

import fs from 'node:fs'
import path from 'node:path'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { until } from '../harness.mjs'
import { startWith } from './inline.helpers.mjs'

const PARAGRAPH =
  'A scale-invariant cascade has **no preferred size**, so the clouds it makes look alike from ' +
  'a plane and from orbit; *every threshold* picks a different set of objects, and the `objscale` ' +
  'package measures them, as [the 2024 paper](https://example.org/papers/dewitt-2024-cloud-sizes) ' +
  'shows for exponents near $D = 4/3$ over three decades of size.'
const DOCUMENT = `## Cloud sizes\n\n${PARAGRAPH}\n\nAfter.\n`

let t
let win
let cache
before(async () => {
  // Opening a .tex builds it; the builds go to a throwaway cache.
  cache = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'mt-hidden-marks-e2e-'))
  process.env.MARKTEXT_LATEX_CACHE = cache
  t = await startWith('')
  win = t.win
})
after(async () => {
  await t?.close()
  if (cache) fs.rmSync(cache, { recursive: true, force: true })
})

/** The paragraph as drawn: its text on screen, its height, and where some words are. */
const drawn = () =>
  win.evaluate(() => {
    const lines = [...document.querySelectorAll('.text-editor .cm-line')]
    const line = lines.find((element) => element.textContent.includes('scale-invariant'))
    const heading = lines.find((element) => element.textContent.includes('Cloud sizes'))
    const at = (word) => {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const index = walker.currentNode.textContent.indexOf(word)
        if (index < 0) continue
        const range = document.createRange()
        range.setStart(walker.currentNode, index)
        range.setEnd(walker.currentNode, index + 1)
        const box = range.getBoundingClientRect()
        return [Math.round(box.left), Math.round(box.top)]
      }
      return null
    }
    return {
      text: line.textContent,
      heading: heading.textContent,
      height: Math.round(line.getBoundingClientRect().height),
      words: { orbit: at('orbit'), package: at('package'), decades: at('decades') }
    }
  })

const select = (anchorText, headText) =>
  t.view(
    (view, [anchorText, headText]) => {
      const doc = view.state.doc.toString()
      view.focus()
      view.dispatch({ selection: { anchor: doc.indexOf(anchorText), head: doc.indexOf(headText) } })
    },
    [anchorText, headText]
  )

test('caret away: the paragraph and the heading read as text', async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAtEndOf('After.')
  await t.settle()
  await t.shot('caret-away')
  const away = await drawn()
  console.log('caret away', JSON.stringify(away))
  assert.equal(away.heading, 'Cloud sizes')
  assert.equal(
    away.text.includes('**') || away.text.includes('`') || away.text.includes('](') || away.text.includes('*every'),
    false,
    away.text
  )
})

test('caret in the bold words: their ** come back, and nothing else does', async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAfter('no pref')
  await t.settle()
  await t.shot('caret-in-bold')
  const inBold = await drawn()
  console.log('caret in bold', JSON.stringify(inBold))
  assert.ok(inBold.text.includes('**no preferred size**'), inBold.text)
  assert.ok(!inBold.text.includes('*every'), inBold.text)
})

const LINK = '[the 2024 paper](https://example.org/papers/dewitt-2024-cloud-sizes)'
const TARGET = 'https://example.org/papers/dewitt-2024-cloud-sizes'

test("caret in the link's text: its [ ] come back and its target does not", async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAfter('the 2024 pa')
  await t.settle()
  await t.shot('caret-in-link')
  const inLink = await drawn()
  console.log('caret in link', JSON.stringify(inLink))
  assert.ok(inLink.text.includes('as [the 2024 paper] shows'), inLink.text)
  assert.ok(!inLink.text.includes('example.org'), inLink.text)
})

test("ArrowRight off the end of the link's text brings its target back", async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAfter('the 2024 paper')
  await t.settle()
  assert.ok(!(await drawn()).text.includes('example.org'))
  await t.press('ArrowRight')
  await t.settle()
  await t.shot('caret-after-bracket')
  assert.equal((await t.caret()).caret.includes('[the 2024 paper]|('), true)
  assert.ok((await drawn()).text.includes(LINK))
})

test('Format > Link with the caret in a link selects its target, on screen; again, it takes the link away', async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAfter('the 2024 pa')
  await t.menu('hyperlinkMenuItem')
  await t.settle()
  await t.shot('link-command-in-link')
  assert.equal((await t.caret()).selected, TARGET)
  assert.ok((await drawn()).text.includes(LINK))
  await t.menu('hyperlinkMenuItem')
  await t.settle()
  assert.equal(await t.markdown(), DOCUMENT.replace(LINK, 'the 2024 paper'))
})

test('a selection from before the link to after it keeps it hidden, and copies its source', async () => {
  await t.openDocument(DOCUMENT)
  await t.app.evaluate(({ clipboard }) => clipboard.writeText(''))
  await select('package', 'shows')
  await t.settle()
  await t.shot('selection-over-link')
  const over = await drawn()
  assert.ok(!over.text.includes('[') && !over.text.includes('example.org'), over.text)
  await t.shortcut('Control+c')
  const copied = await t.app.evaluate(({ clipboard }) => clipboard.readText())
  assert.equal(copied, PARAGRAPH.slice(PARAGRAPH.indexOf('package'), PARAGRAPH.indexOf('shows')))
  assert.ok(copied.includes(LINK), copied)
})

test('a selection from the italic words into the code: both show their marks, the bold does not', async () => {
  await t.openDocument(DOCUMENT)
  await select('threshold', 'bjscale')
  await t.settle()
  await t.shot('selection-italic-to-code')
  const selected = await drawn()
  console.log('selection', JSON.stringify(selected))
  assert.ok(selected.text.includes('*every threshold*'), selected.text)
  assert.ok(selected.text.includes('`objscale`'), selected.text)
  assert.ok(!selected.text.includes('**no'), selected.text)
})

test('caret on the heading: its ## comes back', async () => {
  await t.openDocument(DOCUMENT)
  await t.caretAtEndOf('Cloud sizes')
  await t.settle()
  await t.shot('caret-on-heading')
  assert.equal((await drawn()).heading, '## Cloud sizes')
})

const TEX = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Cloud sizes}',
  'A scale-invariant cascade has \\textbf{no preferred size}, and \\emph{every threshold} picks a different set, as ' +
    '\\href{https://example.org/papers/dewitt-2024}{the 2024 paper} shows; see \\cite{dewitt2024}.',
  '',
  'After.',
  '\\end{document}',
  ''
].join('\n')
const HREF = '\\href{https://example.org/papers/dewitt-2024}{the 2024 paper}'

test('LaTeX: the paragraph and the heading read as text while the caret is away, citations keep their command', async () => {
  const file = path.join(t.workspace, 'cloud-sizes.tex')
  fs.writeFileSync(file, TEX)
  await win.evaluate((pathname) => window.electron.ipcRenderer.send('mt::open-file', pathname, {}), file)
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'cloud-sizes.tex'), 'the .tex file in front')
  await t.caretAtEndOf('After.')
  await t.settle()
  await t.shot('latex-caret-away')
  const away = await drawn()
  assert.equal(away.heading, 'Cloud sizes')
  assert.ok(away.text.includes('has no preferred size, and every threshold picks'), away.text)
  assert.ok(away.text.includes('as the 2024 paper shows; see \\cite{dewitt2024}.'), away.text)
})

test("LaTeX: the caret in an \\href's text shows its braces, and ArrowLeft past the { shows its address", async () => {
  await t.caretAfter('{the 2024 pa')
  await t.settle()
  await t.shot('latex-caret-in-href')
  const inText = await drawn()
  assert.ok(inText.text.includes('as {the 2024 paper} shows'), inText.text)
  await t.caretAfter('}{')
  await t.press('ArrowLeft')
  await t.settle()
  await t.shot('latex-caret-before-href-text')
  assert.ok((await drawn()).text.includes(HREF))
})

test('LaTeX: the caret in bold text shows its command, and on the heading line the heading\'s', async () => {
  await t.caretAfter('no pref')
  await t.settle()
  assert.ok((await drawn()).text.includes('\\textbf{no preferred size}'))
  await t.caretAfter('Cloud si')
  await t.settle()
  assert.equal((await drawn()).heading, '\\section{Cloud sizes}')
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
