// Sync between a blog post's page and its note, to the character, on a page
// the app's own exporter wrote and Chromium laid out: what the node tests in
// tests/blogSync read from parsed HTML, here from the real webview. Clicks
// on words in text, a heading, the title and math, on a footnote number, and
// after an edit that is not saved; reveals the other way. Then the page
// following the typing, with nothing written, and not while saves to it are
// held.
//
// These tests share one app and build on each other, in order.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { REPO, startApp, until } from '../harness.mjs'

const FILLER = 14
const filler = (n) => `Filler paragraph ${n} mentions marker${String(n).padStart(2, '0')} among other words, so that the page is long enough to scroll.`

const NOTE = `---
title: Too many exponents
blog_html: ../site/post/index.html
---
The structure of **scale invariant** things is determined by the values of
various [exponents](https://example.com/e "Exponents"). These exponents, such as
$D_f$ and $\\beta$, are defined through a power law[^1] between structure and scale.

## Exponents of clouds

During my Ph.D. I've focused on two categories of exponents: geometrical exponents
for clouds, and statistical exponents for fields, $\\frac{1}{2} < H < 1$.

${Array.from({ length: FILLER }, (_, i) => filler(i + 1)).join('\n\n')}

[^1]: A power law is $y \\propto x^a$.
`

// The site's page for the post, with an empty body MarkText has marked as
// its own, so that the first save writes it. The KaTeX stylesheet is a local
// copy (the exporter would link a CDN's), and a stand-in for the site's
// footnotes.js puts a tooltip inside each footnote reference after load.
const EMPTY_BODY = crypto.createHash('sha256').update('').digest('hex')
const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Too many exponents</title>
    <link rel="stylesheet" href="katex/katex.min.css">
    <style>body { font: 18px/1.6 serif; margin: 0 2em; } .tooltip { display: none; }</style>
</head>
<body>
    <h1 class="article-title">Too many exponents</h1>
    <div class="body markup"><!-- marktext:body:begin sha256=${EMPTY_BODY} --><!-- marktext:body:end --></div>
    <script>
      for (const ref of document.querySelectorAll('.footnote-ref')) {
        const tip = document.createElement('span')
        tip.className = 'tooltip'
        tip.textContent = 'A power law is a relation.'
        ref.appendChild(tip)
      }
    </script>
</body>
</html>
`

let t
let win

// The id of the blog page's webview on show, wherever it is (while a reload
// loads behind it, there are two; see BlogPreview.vue), or null. A page
// removed while it is asked something never answers, hence the time limits.
const frontGuest = () =>
  t.app.evaluate(async ({ webContents }) => {
    const ask = (contents, source) =>
      Promise.race([contents.executeJavaScript(source).catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
    for (const host of webContents.getAllWebContents()) {
      if (host.getType() === 'webview' || host.isDestroyed()) continue
      const id = await ask(host, '(() => { const el = document.querySelector(".blog-preview-page webview:not(.behind)"); return el ? el.getWebContentsId() : null })()')
      if (id !== null && webContents.fromId(id)) return id
    }
    return null
  })

// Run `source` (an expression) in the blog page.
const inPage = async (source) => {
  const id = await frontGuest()
  if (id === null) return null
  return t.app.evaluate(({ webContents }, { id, source }) => {
    const guest = webContents.fromId(id)
    if (!guest || guest.isDestroyed()) return null
    return Promise.race([guest.executeJavaScript(source), new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
  }, { id, source })
}

const fromMenu = (channel) =>
  t.app.evaluate(({ BrowserWindow }, channel) => BrowserWindow.getAllWindows()[0].webContents.send(channel), channel)

const caretOffset = () => t.view((view) => view.state.selection.main.head)
const editorText = () => t.view((view) => view.state.doc.toString())

// The box of the k-th character of the nth text node on the page that holds
// `text` (the MathML copy of math left out), after scrolling it to the middle.
const charBox = (text, k, nth = 0) =>
  inPage(`(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.parentElement.closest('.katex-mathml, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    })
    let seen = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.nodeValue.indexOf(${JSON.stringify(text)})
      if (at === -1 || seen++ < ${nth}) continue
      node.parentElement.scrollIntoView({ block: 'center' })
      const range = document.createRange()
      range.setStart(node, at + ${k})
      range.setEnd(node, at + ${k} + 1)
      const r = range.getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }
    return null
  })()`)

// A Cmd/Ctrl-click at a point of the page.
const modClick = async (x, y) => {
  const id = await frontGuest()
  return t.app.evaluate(({ webContents }, { id, x, y, modifiers }) => {
    const guest = webContents.fromId(id)
    const event = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers }
    guest.sendInputEvent({ type: 'mouseDown', ...event })
    guest.sendInputEvent({ type: 'mouseUp', ...event })
  }, { id, x, y, modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] })
}

// Click just inside the left edge of the k-th character of `text`, which puts
// the page's caret before it; the editor's caret must go to `expected`.
const clickAndExpect = async (text, k, expected, nth = 0) => {
  const box = await charBox(text, k, nth)
  assert.ok(box, `"${text}" is on the page`)
  await t.settle()
  await modClick(box.left + Math.min(2, box.width / 4), box.top + box.height / 2)
  await until(async () => (await caretOffset()) === expected, `the caret at ${expected} for "${text}"[${k}]`, 5000).catch(async (error) => {
    const at = await caretOffset()
    const source = await editorText()
    throw new Error(`${error.message}: it is at ${at} (…${source.slice(at - 15, at)}|${source.slice(at, at + 15)}…)`)
  })
}

// The marks a reveal drew: the caret bar (2 px wide) and the boxes.
const marks = () =>
  inPage(`[...document.querySelectorAll('[data-mt-mark]')].map((m) => {
    const r = m.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })`)

const reveal = async (offset) => {
  await t.view((view, offset) => {
    view.dispatch({ selection: { anchor: offset }, scrollIntoView: true })
    view.focus()
  }, offset)
  await inPage('document.querySelectorAll("[data-mt-mark]").forEach((m) => m.remove()), true')
  await fromMenu('mt::preview-reveal-caret')
  return until(async () => {
    const shown = await marks()
    return shown.length ? shown : null
  }, 'the page marks the place')
}

before(async () => {
  t = await startApp({
    open: ['blog/post.md'],
    files: { 'blog/post.md': NOTE, 'site/post/index.html': PAGE },
    preferences: { footnote: true, autoSave: false },
    size: { width: 1400, height: 850 }
  })
  win = t.win
  fs.cpSync(path.join(REPO, 'node_modules/katex/dist/katex.min.css'), path.join(t.workspace, 'site/post/katex/katex.min.css'))
  fs.cpSync(path.join(REPO, 'node_modules/katex/dist/fonts'), path.join(t.workspace, 'site/post/katex/fonts'), { recursive: true })
})
after(() => t?.close())

test('a save writes the page, which the preview shows', async () => {
  await until(() => t.store('editor', (s) => Boolean(s.currentFile && s.currentFile.blogPost)), 'the note is paired')
  // What a save of the note does to its page.
  await t.store('editor', (s) => s.BLOG_POST_SYNC(s.currentFile.id, 'save'))
  await until(() => /class="footnote-ref"/.test(t.readFile('site/post/index.html')), 'the page written')
  await win.locator('.blog-preview webview:not(.behind)').waitFor({ state: 'visible' })
  await until(
    () => inPage('document.readyState === "complete" && document.querySelectorAll(".footnote-ref .tooltip").length === 1 && document.fonts.status === "loaded"'),
    'the written page loaded, its script run'
  )
  await t.shot('blog-sync-page')
})

test('a click on a word in text, in bold, in a heading or in the title puts the caret before the character clicked', async () => {
  await clickAndExpect('invariant', 3, NOTE.indexOf('invariant') + 3)
  await clickAndExpect('determined', 0, NOTE.indexOf('determined'))
  await clickAndExpect('clouds', 2, NOTE.indexOf('Exponents of clouds') + 'Exponents of '.length + 2)
  await clickAndExpect('Too many', 4, NOTE.indexOf('many'))
  await clickAndExpect('marker12', 6, NOTE.indexOf('marker12') + 6)
})

test('a click on a letter of math lands on the command that drew it', async () => {
  await clickAndExpect('β', 0, NOTE.indexOf('\\beta'))
})

test('a click on a footnote number lands on its reference', async () => {
  const box = await inPage(`(() => {
    const ref = document.querySelector('.footnote-ref sup')
    ref.scrollIntoView({ block: 'center' })
    const r = ref.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })()`)
  await modClick(box.left + box.width / 2, box.top + box.height / 2)
  await until(async () => (await caretOffset()) === NOTE.indexOf('[^1]'), 'the caret on [^1]')
})

const pageShows = (text) => inPage(`document.querySelector('.body.markup').textContent.includes(${JSON.stringify(text)})`)

test('after an edit that is not saved, a click lands on the character clicked, before and after the page shows the edit', async () => {
  // Words added above the place, in the editor only.
  await t.view((view) => {
    const at = view.state.doc.toString().indexOf('During my')
    view.dispatch({ changes: { from: at, insert: 'Lately, and at some length, ' }, userEvent: 'input' })
  })
  const edited = await editorText()
  assert.notEqual(edited, NOTE)
  // At once: the page is still as saved.
  await clickAndExpect('geometrical', 4, edited.indexOf('geometrical') + 4)
  // A moment later the page shows the edit; a click on the new words finds them.
  await until(() => pageShows('Lately, and at some length'), 'the page shows the edit')
  await clickAndExpect('Lately', 2, edited.indexOf('Lately') + 2)
  await clickAndExpect('marker03', 7, edited.indexOf('marker03') + 7)
  assert.equal(t.readFile('blog/post.md'), NOTE, 'the note on disk is as it was')
})

test('a reveal marks the word and draws the caret between the same two characters', async () => {
  const text = await editorText()
  const shown = await reveal(text.indexOf('statistical') + 5)
  const letter = await charBox('statistical', 5)
  const bar = shown.find((m) => m.width <= 2.5)
  assert.ok(bar, 'a caret bar')
  assert.ok(Math.abs(bar.left + 1 - letter.left) <= 1.5, `the bar at ${bar.left + 1}, the boundary at ${letter.left}`)
  const word = shown.find((m) => m.width > 2.5)
  const first = await charBox('statistical', 0)
  assert.ok(word && Math.abs(word.left - first.left) <= 1.5 && word.width > 5 * first.width, 'the word marked')
})

test('a reveal from inside a footnote reference marks its number, and from math its glyph', async () => {
  const text = await editorText()
  let shown = await reveal(text.indexOf('[^1]') + 2)
  const number = await inPage('(() => { const r = document.querySelector(".footnote-ref sup").getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width } })()')
  assert.ok(
    shown.some((m) => Math.abs(m.left - number.left) <= 1.5 && Math.abs(m.top - number.top) <= 1.5),
    `the number marked: ${JSON.stringify(shown)} vs ${JSON.stringify(number)}`
  )

  shown = await reveal(text.indexOf('\\beta'))
  const beta = await charBox('β', 0)
  const bar = shown.find((m) => m.width <= 2.5)
  assert.ok(bar && Math.abs(bar.left + 1 - beta.left) <= 1.5, `the bar before β: ${JSON.stringify(shown)} vs ${JSON.stringify(beta)}`)
})

test('typing shows on the page a moment later, in place, and nothing is written', async () => {
  const pageOnDisk = t.readFile('site/post/index.html')
  // The reader is at marker10's paragraph; the word goes in above it.
  const reading = 'marker10'
  await inPage(`(() => {
    window.dispatchEvent(new WheelEvent('wheel'))
    const p = [...document.querySelectorAll('.body.markup p')].find((el) => el.textContent.includes(${JSON.stringify(reading)}))
    window.scrollTo(0, window.scrollY + p.getBoundingClientRect().top - 100)
    return true
  })()`)
  await win.waitForTimeout(300) // the place is reported after the scrolling stops
  const top = () => inPage(`[...document.querySelectorAll('.body.markup p')].find((el) => el.textContent.includes(${JSON.stringify(reading)})).getBoundingClientRect().top`)
  const before = await top()
  await t.caretAfter('Filler paragraph 2 mentions')
  await t.type(' qzjxvq and a few more words, enough to wrap onto another line of the page')
  await until(() => pageShows('qzjxvq and a few more words'), 'the page shows the typing', 10000)
  const after = await top()
  assert.ok(Math.abs(after - before) <= 1, `marker10's paragraph stayed in place (was ${before}, now ${after})`)
  assert.equal(t.readFile('blog/post.md'), NOTE, 'the note on disk is as it was')
  assert.equal(t.readFile('site/post/index.html'), pageOnDisk, 'the page on disk is as it was')
})

test('while saves to the page are held, the page is shown as on disk', async () => {
  await t.store('editor', (s) => s.BLOG_POST_HOLD(s.currentFile.id, true))
  await until(async () => (await pageShows('qzjxvq')) === false, 'the page without the unsaved words')
  await t.caretAfter('Filler paragraph 4 mentions')
  await t.type(' heldword')
  await win.waitForTimeout(1600) // longer than the pause before the page follows
  assert.equal(await pageShows('heldword'), false, 'typing does not show while held')
  // Resumed: the page is written from the note as saved, and typing shows again.
  await t.store('editor', (s) => s.BLOG_POST_HOLD(s.currentFile.id, false))
  await t.caretAfter('Filler paragraph 5 mentions')
  await t.type(' resumed')
  await until(async () => (await pageShows('resumed')) && pageShows('heldword'), 'the page follows the typing again', 10000)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
