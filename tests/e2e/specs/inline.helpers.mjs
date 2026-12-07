// Helpers shared by the editing specs: opening a document, reading the caret,
// pointing at text, and reaching the app's shortcuts and menu items.

import fs from 'node:fs'
import path from 'node:path'
import { SHORTCUT_MODIFIER, startApp } from '../harness.mjs'

/** Start the app with one document open and return the harness API plus the helpers below. */
export const startWith = async (markdown) => {
  const t = await startApp({ open: ['start.md'], files: { 'start.md': markdown }, project: false })
  const { win } = t
  let documentCount = 0

  /** Open `markdown` as a new file in a new tab, the way File > Open does. */
  t.openDocument = async (text) => {
    const file = path.join(t.workspace, `inline-${++documentCount}.md`)
    fs.writeFileSync(file, text)
    await win.evaluate((filePath) => window.electron.ipcRenderer.send('mt::open-file', filePath, {}), file)
    await win.waitForFunction(
      (filePath) => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
        const { currentFile } = pinia._s.get('editor')
        return currentFile && currentFile.pathname === filePath
      },
      file
    )
    await t.settle()
    return file
  }

  /**
   * The selection, as the lines of the document holding its ends, with `|` at
   * each end: `{ caret }` when collapsed, otherwise `{ anchor, focus, selected }`.
   */
  t.caret = () =>
    t.view((view) => {
      const { doc, selection } = view.state
      const describe = (pos) => {
        const line = doc.lineAt(pos)
        return line.text.slice(0, pos - line.from) + '|' + line.text.slice(pos - line.from)
      }
      const { anchor, head, empty, from, to } = selection.main
      if (empty) return { caret: describe(head) }
      return { anchor: describe(anchor), focus: describe(head), selected: doc.sliceString(from, to) }
    })

  /** The on-screen box of the first (or `nth`) visible occurrence of `text` in the editor. */
  t.boxOf = async (text, nth = 0) => {
    const box = await win.evaluate(
      ([needle, index]) => {
        const content = document.querySelector('.text-editor .cm-content')
        const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
        let seen = 0
        while (walker.nextNode()) {
          const node = walker.currentNode
          for (let at = node.textContent.indexOf(needle); at >= 0; at = node.textContent.indexOf(needle, at + 1)) {
            const range = document.createRange()
            range.setStart(node, at)
            range.setEnd(node, at + needle.length)
            const { left, top, width, height } = range.getBoundingClientRect()
            if (width > 0 && seen++ === index) return { x: left, y: top, width, height }
          }
        }
        return null
      },
      [text, nth]
    )
    if (!box) throw new Error(`"${text}" is not visible in the editor`)
    return box
  }

  /** Click on `text`; `at` is the horizontal position within it, from 0 (left edge) to 1. */
  t.clickOn = async (text, { at = 0.5, clickCount = 1 } = {}) => {
    const box = await t.boxOf(text)
    await win.mouse.click(box.x + box.width * at, box.y + box.height / 2, { clickCount })
    await t.settle()
  }

  /** Select a word by double-clicking it. */
  t.selectWord = async (text) => {
    await t.clickOn(text, { clickCount: 2 })
  }

  /**
   * Press an application shortcut such as `Control+B`. The app's shortcuts are handled in
   * the main process before the page sees the key, which Playwright's own keyboard does
   * not go through, so the key is sent as window input.
   */
  t.shortcut = async (combination) => {
    const keys = combination.split('+')
    const keyCode = keys.pop()
    const modifiers = keys.map((key) => (key === 'Control' ? SHORTCUT_MODIFIER : key.toLowerCase()))
    await t.app.evaluate(
      ({ BrowserWindow }, input) => {
        const { webContents } = BrowserWindow.getAllWindows()[0]
        webContents.sendInputEvent({ type: 'keyDown', ...input })
        webContents.sendInputEvent({ type: 'keyUp', ...input })
      },
      { keyCode, modifiers }
    )
    await t.settle()
  }

  /**
   * Click an item of the application menu, found by its id (`strongMenuItem`) or,
   * for an item that has none, its label (`Clear Format`), as the user's click
   * on it would.
   */
  t.menu = async (name) => {
    const found = await t.app.evaluate(({ BrowserWindow, Menu }, wanted) => {
      const find = (items) => {
        for (const item of items) {
          if (item.id === wanted || item.label === wanted) return item
          const inner = item.submenu && find(item.submenu.items)
          if (inner) return inner
        }
        return null
      }
      const item = find(Menu.getApplicationMenu().items)
      if (!item) return false
      const window = BrowserWindow.getAllWindows()[0]
      item.click({}, window, window.webContents)
      return true
    }, name)
    if (!found) throw new Error(`The menu has no item "${name}"`)
    await t.settle()
  }

  t.isSaved = () => t.store('editor', (s) => s.currentFile.isSaved)

  return t
}
