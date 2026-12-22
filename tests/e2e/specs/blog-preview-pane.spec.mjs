// The blog preview: a paired markdown file shows its .html page beside the
// editor, a write changes the page in place (or reloads it), a modified click in the
// page moves the editor's caret there, and the View menu's reveal command
// scrolls the page to the caret and marks it. A change on disk to the page or
// a file next to it reloads the page too. (Sync on a page the exporter
// rendered, math and footnotes included: blog-sync.spec.mjs.)
//
// The pairing itself is teammate work (store/documents/blogPost.js); here a tab gets its
// `blogPost` through the store, as that code will set it.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

// A page shaped like a Thought Cloud post, at site/post/index.html under the
// workspace. There is no git repository around it, so the preview may read
// site/ (the directory above the page), where the stylesheet is.
const PARAGRAPHS = 40
const word = (n) => `marker${String(n).padStart(2, '0')}`
const sentence = (n) => `Paragraph ${n} talks about ${word(n)} at some length so that it wraps onto a second line in a narrow pane, which is what the preview usually is.`

const markdown = [
  '---',
  'title: A test post',
  '---',
  '',
  ...Array.from({ length: PARAGRAPHS }, (_, i) => [sentence(i + 1), '']).flat()
].join('\n')

const page = (extraFirst = '') => `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>A test post - Thought Cloud</title>
    <link rel="stylesheet" href="../post.css">
</head>
<body>
    <main class="content">
        <header class="article-header"><h1 class="article-title">A test post</h1></header>
        <div class="article-body">
            <div class="body markup" dir="auto"><!-- marktext:body:begin sha256=${'0'.repeat(64)} -->${extraFirst}
<iframe id="plot" src="plot.html" width="400" height="120"></iframe>
${Array.from({ length: PARAGRAPHS }, (_, i) => `<p>${sentence(i + 1)}</p>`).join('\n')}
<!-- marktext:body:end --></div>
        </div>
    </main>
</body>
</html>`

// The iframe's page fetches a file next to it, as the site's plots do.
const plot = `<!DOCTYPE html><html><body><div id="out">waiting</div><script>
fetch('data.json').then((r) => r.json()).then((d) => { document.getElementById('out').textContent = 'loaded ' + d.value })
  .catch((e) => { document.getElementById('out').textContent = 'failed ' + e })
</script></body></html>`

let t
let win
let htmlPath

// What a menu item or its keyboard shortcut sends to the window.
const fromMenu = (channel) =>
  t.app.evaluate(({ BrowserWindow }, channel) => BrowserWindow.getAllWindows()[0].webContents.send(channel), channel)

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

// Run `source` (an expression) in the preview page.
const inPage = async (source) => {
  const id = await frontGuest()
  if (id === null) return null
  return t.app.evaluate(({ webContents }, { id, source }) => {
    const guest = webContents.fromId(id)
    if (!guest || guest.isDestroyed()) return null
    return Promise.race([guest.executeJavaScript(source), new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
  }, { id, source })
}

const pageLoaded = () => inPage('document.readyState === "complete" && !!document.querySelector(".body.markup")')

// The top of paragraph n relative to the preview's viewport.
const paragraphTop = (n) =>
  inPage(`[...document.querySelectorAll('.body.markup p')][${n - 1}].getBoundingClientRect().top`)

// The caret's offset in the editor's text, and whether it is on screen.
const caretOffset = () => t.view((view) => view.state.selection.main.head)
const caretInView = () =>
  t.view((view) => {
    const at = view.coordsAtPos(view.state.selection.main.head)
    const box = view.scrollDOM.getBoundingClientRect()
    return Boolean(at) && at.top >= box.top && at.bottom <= box.bottom
  })

const switchTo = (name) =>
  t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.pathname.endsWith(name))), name)

const setBlogPost = (blogPost) =>
  t.store('editor', (s, blogPost) => {
    s.tabs.find((tab) => tab.pathname.endsWith('post.md')).blogPost = blogPost
  }, blogPost)

before(async () => {
  t = await startApp({
    open: ['other.md', 'post.md'],
    files: {
      'post.md': markdown,
      'other.md': 'An unpaired note.\n',
      'site/post.css': 'body { font-family: serif; margin: 0 1em; } .article-title { font-size: 1.4em; }',
      'site/post/index.html': page(),
      'site/post/plot.html': plot,
      'site/post/data.json': '{ "value": 42 }'
    },
    size: { width: 1200, height: 800 }
  })
  win = t.win
  htmlPath = path.join(t.workspace, 'site/post/index.html')
})
after(() => t?.close())

test('the pane shows for a paired tab and not for others', async () => {
  await switchTo('post.md')
  assert.equal(await win.locator('.blog-preview').count(), 0, 'no pane before pairing')

  await setBlogPost({ htmlPath, held: false, revision: 0 })
  await win.locator('.blog-preview webview:not(.behind)').waitFor({ state: 'visible' })
  await until(pageLoaded, 'the page loaded')
  assert.equal(await inPage('document.title'), 'A test post - Thought Cloud')
  assert.equal(await inPage('getComputedStyle(document.body).fontFamily'), 'serif', 'the site stylesheet applies')

  await switchTo('other.md')
  await until(async () => !(await win.locator('.blog-preview').isVisible()), 'pane hidden for the unpaired tab')
  await switchTo('post.md')
  await win.locator('.blog-preview').waitFor({ state: 'visible' })
  await t.shot('blog-preview-pane')
})

test('an iframe in the page can fetch a file next to its own page', async () => {
  await until(
    () => inPage('document.getElementById("plot").contentDocument?.getElementById("out")?.textContent === "loaded 42"'),
    'the iframe fetched data.json'
  )
})

test('a new revision is put into the page without a reload, and the same text stays in view', async () => {
  await inPage('document.querySelectorAll(".body.markup p")[24].scrollIntoView({ block: "start" }), true')
  await win.waitForTimeout(400) // the preload saves the place after scrolling settles
  const before = await paragraphTop(25)
  await inPage('window.__beforeWrite = true')
  // The plot is running: its page is not loaded again.
  await inPage('document.getElementById("plot").contentWindow.__running = true')

  // A write that adds a paragraph above: the same pixel offset would now show
  // different text.
  fs.writeFileSync(htmlPath, page('<p>A new opening paragraph, written by the save, that pushes everything below it down the page by a line or two.</p>'))
  await setBlogPost({ htmlPath, held: false, revision: 1 })

  await until(async () => (await inPage('document.querySelectorAll(".body.markup p").length')) === PARAGRAPHS + 1, 'new content')
  await win.waitForTimeout(300)
  assert.equal(await inPage('window.__beforeWrite'), true, 'the page was not loaded again')
  assert.equal(await inPage('document.getElementById("plot").contentWindow.__running'), true, 'nor was the plot')
  // Paragraph 25 of the markdown is the 26th <p> now.
  const after = await paragraphTop(26)
  assert.ok(Math.abs(after - before) < 4, `paragraph stayed in place (was ${before}, now ${after})`)
  assert.ok((await inPage('window.scrollY')) > 0, 'not back at the top')
  // For a moment after a reload the page holds its place against scrolls that
  // are not the reader's; let that pass before the next test scrolls by script.
  await win.waitForTimeout(600)
})

// What the page holds, against the same HTML loaded afresh.
const pageIs = (html) =>
  inPage(`(() => {
    const fresh = new DOMParser().parseFromString(${JSON.stringify(html)}, 'text/html')
    const now = document.body.cloneNode(true)
    now.querySelectorAll('[data-from-script]').forEach((el) => el.remove())
    return now.isEqualNode(fresh.body)
  })()`)

test('whatever changes in the page, it ends as if it had been loaded again', async () => {
  let { revision } = await t.store('editor', (s) => ({ ...s.tabs.find((tab) => tab.pathname.endsWith('post.md')).blogPost }))
  const write = async (html) => {
    fs.writeFileSync(htmlPath, html)
    await setBlogPost({ htmlPath, held: false, revision: ++revision })
    await until(() => pageIs(html), 'the page as written')
  }
  // What a script of the site adds is left where it is.
  await inPage(`(() => {
    const p = document.querySelectorAll('.body.markup p')[9]
    const tip = document.createElement('span')
    tip.dataset.fromScript = ''
    tip.textContent = 'tip'
    p.append(tip)
    window.__beforeWrite = true
    document.getElementById('plot').contentWindow.__running = true
    return true
  })()`)
  const base = page()
  const change = (from, to) => {
    assert.ok(base.includes(from), from)
    return base.replace(from, to)
  }
  const paragraph = (n) => `<p>${sentence(n)}</p>`
  for (const html of [
    change('talks about marker10', 'speaks <em>at length</em> of marker10 and <a href="https://example.com">more</a>'),
    change(`${paragraph(3)}\n${paragraph(4)}\n`, ''),
    change(paragraph(7), `<ul><li>one</li><li>two</li></ul>\n<blockquote>${paragraph(7)}</blockquote>`),
    change(paragraph(7), `<ul><li>one</li><li class="x">two and a half</li><li>three</li></ul>`),
    change(paragraph(1), `${paragraph(40)}\n${paragraph(1)}`),
    change(paragraph(40), '<table><tbody><tr><td>1</td></tr></tbody></table><!-- a comment --> loose text'),
    base
  ]) await write(html)
  assert.equal(await inPage('window.__beforeWrite'), true, 'never loaded again')
  assert.equal(await inPage('document.getElementById("plot").contentWindow.__running'), true, 'the plot ran on')
  assert.equal(await inPage('document.querySelectorAll("[data-from-script]").length'), 1, 'what a script added stays')

  // A new heading is for the scripts that list them: the page is loaded again.
  await write(change(paragraph(2), `<h2 id="new">New</h2>\n${paragraph(2)}`))
  await until(async () => (await inPage('window.__beforeWrite')) !== true && pageLoaded(), 'loaded again for a heading')
  await write(page('<p>A new opening paragraph, written by the save, that pushes everything below it down the page by a line or two.</p>'))
  await until(async () => (await win.locator('.blog-preview webview').count()) === 1 && pageLoaded(), 'one page on show')
  await win.waitForTimeout(600)
})

test('with the editor dragged to its narrowest, its text wraps inside it', async () => {
  const divider = await win.locator('.preview-divider').boundingBox()
  const y = divider.y + divider.height / 2
  await win.mouse.move(divider.x + divider.width / 2, y)
  await win.mouse.down()
  await win.mouse.move(divider.x - 2000, y, { steps: 8 }) // as far left as it goes
  await win.mouse.up()
  await t.settle()

  const { paneRight, textRight, paneWidth } = await win.evaluate(() => {
    const pane = document.querySelector('.editor-side').getBoundingClientRect()
    const paragraphs = [...document.querySelectorAll('#ag-editor-id .ag-paragraph')]
    return {
      paneRight: pane.right,
      paneWidth: pane.width,
      textRight: Math.max(...paragraphs.map((p) => p.getBoundingClientRect().right))
    }
  })
  assert.ok(paneWidth < 400, `the editor is narrow (${paneWidth})`)
  assert.ok(textRight <= paneRight, `text ends at ${textRight}, inside the editor that ends at ${paneRight}`)

  // Put the divider back near the middle for the tests that follow.
  const moved = await win.locator('.preview-divider').boundingBox()
  await win.mouse.move(moved.x + moved.width / 2, y)
  await win.mouse.down()
  await win.mouse.move(divider.x + divider.width / 2, y, { steps: 8 })
  await win.mouse.up()
  await t.settle()
})

test('a held page shows that it is not being updated', async () => {
  await setBlogPost({ htmlPath, held: true, revision: 1 })
  await win.locator('.blog-preview-hint').waitFor({ state: 'visible' })
  await setBlogPost({ htmlPath, held: false, revision: 1 })
  await until(async () => (await win.locator('.blog-preview-hint').count()) === 0, 'hint gone')
  // Held and resumed, the page was loaded again (without and with the
  // note's unsaved text); the next test clicks in it.
  await until(async () => (await win.locator('.blog-preview webview').count()) === 1 && pageLoaded(), 'the page shown again')
})

test('a modified click on a sentence far down the page puts the caret there', async () => {
  const n = 36
  // Where marker36 is in the page, as viewport coordinates of the guest.
  const point = await inPage(`(() => {
    const p = [...document.querySelectorAll('.body.markup p')].find((el) => el.textContent.includes('${word(n)}'))
    p.scrollIntoView({ block: 'center' })
    const text = p.firstChild
    const range = document.createRange()
    const at = text.nodeValue.indexOf('${word(n)}')
    range.setStart(text, at + 2)
    range.setEnd(text, at + 3)
    const r = range.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  await win.waitForTimeout(200)
  const id = await frontGuest()
  await t.app.evaluate(({ webContents }, { id, point, modifiers }) => {
    const guest = webContents.fromId(id)
    const event = { x: point.x, y: point.y, button: 'left', clickCount: 1, modifiers }
    guest.sendInputEvent({ type: 'mouseDown', ...event })
    guest.sendInputEvent({ type: 'mouseUp', ...event })
  }, { id, point, modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] })

  // The click was on the third letter; the caret lands on either side of it.
  const at = (await t.markdown()).indexOf(word(n))
  await until(async () => (await caretOffset()) === at + 2 || (await caretOffset()) === at + 3, `the caret in ${word(n)}`)
  assert.ok(await caretInView(), 'the caret is scrolled into view')
  assert.deepEqual(t.errors(), [])
})

test('the reveal command scrolls the page to the caret and marks it', async () => {
  await inPage('window.scrollTo(0, document.body.scrollHeight), true')
  await t.caretAfter(word(5))
  await fromMenu('mt::preview-reveal-caret')
  // The 6th <p>: the save added one above. The mark is on its word, in view.
  await until(
    () => inPage(`(() => {
      const p = document.querySelectorAll('.body.markup p')[5].getBoundingClientRect()
      const marks = [...document.querySelectorAll('[data-mt-mark]')].map((m) => m.getBoundingClientRect())
      return marks.length > 0 && p.top > 0 && p.bottom < window.innerHeight && marks.every((m) => m.top >= p.top - 4 && m.bottom <= p.bottom + 4)
    })()`),
    'paragraph 5 in view in the page, marked'
  )
})

test('the reload command brings in a change to a file the page loads', async () => {
  // The site's stylesheet changes outside MarkText; no save of the note is involved.
  fs.appendFileSync(path.join(t.workspace, 'site/post.css'), '\n.article-title { color: rgb(1, 2, 3); }\n')
  await fromMenu('mt::invalidate-image-cache') // View > Reload Images and Blog Preview
  await until(
    async () => (await inPage('getComputedStyle(document.querySelector(".article-title")).color')) === 'rgb(1, 2, 3)',
    'the page shows the new style'
  )
})

test('a change to the page on disk, with no save, reloads it', async () => {
  fs.writeFileSync(htmlPath, page('<p>Rebuilt by a script outside MarkText.</p>'))
  await until(
    async () => (await inPage('document.body.innerText.includes("Rebuilt by a script")')) === true,
    'the page shows the change'
  )
})

test('a change to a file next to the page reloads it', async () => {
  await until(pageLoaded, 'page loaded')
  fs.writeFileSync(path.join(t.workspace, 'site/post/data.json'), '{ "value": 43 }')
  await until(
    () => inPage('document.getElementById("plot").contentDocument?.getElementById("out")?.textContent === "loaded 43"'),
    'the plot shows the new data'
  )
})

test('a write by MarkText itself is put into the page, and the watcher does not reload it after', async () => {
  await until(pageLoaded, 'page loaded')
  await win.waitForTimeout(600) // past the reload of the test before
  await inPage('window.__beforeWrite = true')
  fs.writeFileSync(htmlPath, page('<p>Written by a save.</p>'))
  const { revision } = await t.store('editor', (s) => ({ ...s.tabs.find((tab) => tab.pathname.endsWith('post.md')).blogPost }))
  await setBlogPost({ htmlPath, held: false, revision: revision + 1 })
  await until(() => inPage('document.body.innerText.includes("Written by a save.")'), 'the page shows the write')
  await win.waitForTimeout(1500) // longer than the watcher's report takes
  assert.equal(await inPage('window.__beforeWrite'), true, 'no reload from the watcher')
})

test('the docked pane has no buttons of its own, and the View menu hides and shows it', async () => {
  // The title bar's buttons hide it and move it to its own window.
  assert.equal(await win.locator('.docked-preview .preview-tools').count(), 0)
  await fromMenu('mt::preview-toggle') // View > Toggle Preview
  await until(async () => !(await win.locator('.blog-preview').isVisible()), 'pane hidden')
  await fromMenu('mt::preview-toggle')
  await win.locator('.blog-preview').waitFor({ state: 'visible' })
})

test('the title bar button hides and shows the pane, and is there only for a paired tab', async () => {
  const button = win.locator('[data-testid="toggle-preview"]')
  await button.click()
  await until(async () => !(await win.locator('.blog-preview').isVisible()), 'pane hidden')
  await button.click()
  await win.locator('.blog-preview').waitFor({ state: 'visible' })

  await switchTo('other.md')
  assert.equal(await button.count(), 0, 'no preview button for a note with no page')
  await switchTo('post.md')
  await button.waitFor()
})

test('the title bar button switches source code mode on and off', async () => {
  const button = win.locator('[data-testid="toggle-source-code"]')
  await button.click()
  await win.locator('.text-editor.plain').waitFor()
  assert.equal(await t.store('preferences', (s) => s.sourceCode), true)
  await button.click()
  await until(async () => (await win.locator('.text-editor.plain').count()) === 0, 'source code mode off')
  assert.equal(await t.store('preferences', (s) => s.sourceCode), false)
})
