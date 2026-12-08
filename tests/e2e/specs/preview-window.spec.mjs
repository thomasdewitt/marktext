// The preview in a window of its own: moved out of the editor window with
// the pane's button, it follows the tab in front, takes clicks back to the
// source, and comes back beside the editor from its own button.
//
// These tests share one app and build on each other, in order.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
let win
let htmlPath

const PARAGRAPHS = 30
const word = (n) => `marker${String(n).padStart(2, '0')}`
const sentence = (n) => `Paragraph ${n} talks about ${word(n)} at some length so that it wraps onto a second line in a narrow window.`
const markdown = Array.from({ length: PARAGRAPHS }, (_, i) => sentence(i + 1)).join('\n\n') + '\n'
const page = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>A test post</title></head>
<body><div class="body markup">
${Array.from({ length: PARAGRAPHS }, (_, i) => `<p>${sentence(i + 1)}</p>`).join('\n')}
</div></body></html>
`

// The editor window and the preview window, as Electron sees them.
const windows = () =>
  t.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), preview: w.webContents.getURL().includes('type=preview') }))
  )
const previewWindowCount = async () => (await windows()).filter((w) => w.preview).length

// Wait for the preview window and give it a size: the headless display has
// no screen size for the app to fit a new window to.
const previewWindowOpen = async () => {
  await until(async () => (await previewWindowCount()) === 1, 'a preview window')
  await t.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('type=preview')).setSize(700, 800)
  })
}

// The preview window's own page (the pane, not the blog page inside it).
const previewPage = () => t.app.windows().find((p) => p.url().includes('type=preview'))

const fromMenu = (channel) =>
  t.app.evaluate(({ BrowserWindow }, channel) => {
    const editor = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('type=preview'))
    editor.webContents.send(channel)
  }, channel)

// The id of the blog page's webview on show, wherever it is (while a reload
// loads behind it, there are two; see BlogPreview.vue), or null. A page
// removed while it is asked something never answers, hence the time limits.
const frontGuest = () =>
  t.app.evaluate(async ({ webContents }) => {
    const ask = (contents, source) =>
      Promise.race([contents.executeJavaScript(source).catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
    for (const host of webContents.getAllWebContents()) {
      if (host.getType() === 'webview' || host.isDestroyed()) continue
      const id = await ask(host, '(() => { const el = document.querySelector(".blog-preview-page webview:not(.behind)"); return el && typeof el.getWebContentsId === "function" ? el.getWebContentsId() : null })()')
      if (id !== null && webContents.fromId(id)) return id
    }
    return null
  })

// Run `source` (an expression) in the blog page, wherever its webview is.
const inPage = async (source) => {
  const id = await frontGuest()
  if (id === null) return null
  return t.app.evaluate(({ webContents }, { id, source }) => {
    const guest = webContents.fromId(id)
    if (!guest || guest.isDestroyed()) return null
    return Promise.race([guest.executeJavaScript(source), new Promise((resolve) => setTimeout(() => resolve(null), 2000))])
  }, { id, source })
}
const webviewCount = () =>
  t.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length)
const pageLoaded = () => inPage('document.readyState === "complete" && !!document.querySelector(".body.markup")')

const switchTo = (name) =>
  t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.pathname.endsWith(name))), name)

before(async () => {
  t = await startApp({
    open: ['other.md', 'post.md'],
    files: { 'post.md': markdown, 'other.md': 'An unpaired note.\n', 'site/post/index.html': page },
    size: { width: 1200, height: 800 }
  })
  win = t.win
  htmlPath = path.join(t.workspace, 'site/post/index.html')
  await switchTo('post.md')
  await t.store('editor', (s, htmlPath) => {
    s.tabs.find((tab) => tab.pathname.endsWith('post.md')).blogPost = { htmlPath, held: false, revision: 0 }
  }, htmlPath)
  await win.locator('.blog-preview webview:not(.behind)').waitFor({ state: 'visible' })
  await until(pageLoaded, 'the page loaded beside the editor')
})
after(() => t?.close())

test('the pane button moves the preview to its own window', async () => {
  await win.locator('[data-testid="preview-detach"]').click()
  await previewWindowOpen()
  await until(async () => (await win.locator('.preview-pane').count()) === 0, 'no pane left beside the editor')
  await until(async () => (await webviewCount()) === 1 && (await pageLoaded()), 'the page loaded in the window, and only there')
  assert.equal(await inPage('document.title'), 'A test post')
  const titles = (await windows()).filter((w) => w.preview).map((w) => w.title)
  assert.deepEqual(titles, ['post.md — Preview'])
})

test('the window follows the tab in front', async () => {
  await switchTo('other.md')
  const message = previewPage().locator('.preview-message')
  await message.waitFor({ state: 'visible' })
  assert.equal(await message.textContent(), 'This document has no preview')
  assert.equal(await previewWindowCount(), 1, 'the window stays open')

  await switchTo('post.md')
  await until(async () => (await message.count()) === 0, 'the page is back')
})

test('a modified click in the window puts the caret in the editor', async () => {
  const n = 24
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
  const at = markdown.indexOf(word(n))
  const caret = () => t.view((view) => view.state.selection.main.head)
  await until(async () => (await caret()) === at + 2 || (await caret()) === at + 3, `the caret in ${word(n)}`)
})

test('the reveal command scrolls the page in the window to the caret', async () => {
  await inPage('window.scrollTo(0, document.body.scrollHeight), true')
  await t.caretAfter(word(3))
  await fromMenu('mt::preview-reveal-caret')
  await until(
    () => inPage(`(() => {
      const p = document.querySelectorAll('.body.markup p')[2].getBoundingClientRect()
      const marks = [...document.querySelectorAll('[data-mt-mark]')].map((m) => m.getBoundingClientRect())
      return marks.length > 0 && p.top > 0 && p.bottom < window.innerHeight && marks.every((m) => m.top >= p.top - 4 && m.bottom <= p.bottom + 4)
    })()`),
    'paragraph 3 in view in the window, marked'
  )
})

test('the window button brings the preview back beside the editor', async () => {
  await previewPage().locator('[data-testid="preview-dock"]').click()
  await until(async () => (await previewWindowCount()) === 0, 'the window closed')
  await win.locator('.blog-preview webview:not(.behind)').waitFor({ state: 'visible' })
  await until(pageLoaded, 'the page loaded beside the editor again')
})

test('closing the window hides the preview, and showing it again reopens the window', async () => {
  await win.locator('[data-testid="preview-detach"]').click()
  await previewWindowOpen()
  await until(pageLoaded, 'the page loaded in the window')

  await t.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('type=preview')).close()
  })
  await until(async () => (await previewWindowCount()) === 0, 'the window closed')
  const button = win.locator('[data-testid="toggle-preview"]')
  await until(async () => !(await button.evaluate((el) => el.classList.contains('on'))), 'the preview counts as hidden')
  assert.equal(await win.locator('.preview-pane').count(), 0, 'and is not beside the editor either')

  await button.click()
  await previewWindowOpen()
  await until(pageLoaded, 'with the page')
  assert.deepEqual(t.errors(), [])
})

// On macOS the menu bar is the app's, so with the preview window in front a
// menu item is clicked "in" the preview window. Clicked that way here.
const menuInPreviewWindow = (id) =>
  t.app.evaluate(({ BrowserWindow, Menu }, id) => {
    const preview = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('type=preview'))
    Menu.getApplicationMenu().getMenuItemById(id).click(undefined, preview, preview.webContents)
  }, id)

test('with the preview window in front, Save saves the document and Close Tab closes that window', async () => {
  await t.view((view) => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'Typed before a save.\n' } })
  })
  await menuInPreviewWindow('file.save')
  await until(() => t.readFile('post.md').endsWith('Typed before a save.\n'), 'the note was saved')

  await menuInPreviewWindow('file.close-tab')
  await until(async () => (await previewWindowCount()) === 0, 'the preview window closed')
  assert.equal(await win.locator('.tabs-container li').count() >= 2, true, 'and both tabs are still open')
  assert.deepEqual(t.errors(), [])
})
