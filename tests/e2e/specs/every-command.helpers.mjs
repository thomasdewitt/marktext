// Every item of the menu bar and every command of the palette, run in each
// kind of document and with none open: none may throw, and the app has to be
// in working order afterwards.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

// What leaves the app, or closes what the test runs in.
const LEFT_OUT = /quit|exit|close-window|closeWindow|dev-|devTools|toggleDevelop|minimize|full-?screen|new-window|newWindow|hide|screenshot|print|check-update|checkUpdate/i

/** The sweep for one document of the workspace below, or null for none open. */
export const sweep = (name) => {
  let t
  before(async () => {
    t = await startApp({
      files: {
        'doc.md': '# One\n\nSome *text* here.\n\n- a\n- b\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
        'doc.tex': '\\documentclass{article}\n\\begin{document}\nSome \\emph{text} here.\n\\end{document}\n',
        'doc.bib': '@article{a, title={T}}\n'
      },
      preferences: { autoSave: false }
    })
    // Every question is answered with "cancel", (What would open outside the app is caught by the harness.)
    await t.app.evaluate(({ dialog, app }) => {
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: undefined })
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
      dialog.showMessageBox = async (_win, options = {}) => ({ response: options.cancelId ?? 0, checkboxChecked: false })
      dialog.showErrorBox = () => {}
      app.quit = () => {}
    })
  })
  after(() => t?.close())

  const at = (name) => path.join(t.workspace, name)
  const open = async (name) => {
    await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
      ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
    }, at(name))
    await until(() => t.store('editor', (s, file) => s.currentFile.pathname === file, at(name)), `${name} open`)
    await t.settle()
  }
  const closeAll = async () => {
    await t.store('editor', (s) => void s.CLOSE_TABS(s.tabs.map((tab) => tab.id)))
    await until(() => t.store('editor', (s) => s.tabs.length === 0), 'all tabs closed')
  }
  // Back to a window with only the editor: dialogs gone, one window.
  const tidy = async () => {
    for (let i = 0; i < 3 && (await t.win.locator('.el-overlay:visible').count()); i++) {
      await t.press('Escape')
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    await t.app.evaluate(({ BrowserWindow }) => {
      const [first, ...others] = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)
      void first
      for (const win of others) win.destroy()
    })
  }

  const menuItems = () =>
    t.app.evaluate(({ Menu }) => {
      const all = []
      const walk = (menu, trail) =>
        menu.items.forEach((item, index) => {
          const here = [...trail, index]
          if (item.submenu) walk(item.submenu, here)
          else if (item.type !== 'separator' && item.visible) all.push({ at: here, label: item.label, id: item.id || '', role: item.role || '' })
        })
      walk(Menu.getApplicationMenu(), [])
      return all
    })
  const clickItem = (place) =>
    t.app.evaluate(({ Menu, BrowserWindow }, indexes) => {
      let menu = Menu.getApplicationMenu()
      let item
      for (const index of indexes) {
        item = menu.items[index]
        menu = item && item.submenu
      }
      const win = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0]
      if (item && item.enabled) item.click(undefined, win, win.webContents)
    }, place)

  const reopen = async (name) => {
    if (!name) return closeAll()
    await open(name)
    await t.win.evaluate(() => document.querySelector('.editor-side > .text-editor .cm-content').focus())
  }

  const where = name || 'no document'

  test(`every menu item, with ${where}`, async () => {
    await reopen(name)
    const items = (await menuItems()).filter(({ label, id, role }) => !LEFT_OUT.test(`${label.replace(/\s/g, '')} ${id} ${role}`) && !/^(force )?reload( window)?$/i.test(label))
    assert.ok(items.length > 60, `${items.length} items`)
    for (const item of items) {
      const before = t.errors().length
      try {
        await clickItem(item.at)
        await t.settle(30)
      } catch (error) {
        throw new Error(`${item.label} (${item.id}): ${error.message}`)
      }
      const errors = t.errors().slice(before)
      assert.deepEqual(errors, [], `${item.label} (${item.id}) with ${where}`)
      await tidy()
      const front = await t.store('editor', (s) => s.currentFile.pathname || '')
      if (name && front !== at(name)) await reopen(name)
      if (!name && (await t.store('editor', (s) => s.tabs.length))) await closeAll()
    }
  })

  test(`every palette command, with ${where}`, async () => {
    await reopen(name)
    const ids = await t.store('commandCenter', (s) => s.rootCommand.subcommands.map((command) => command.id))
    for (const id of ids.filter((each) => !LEFT_OUT.test(each))) {
      const before = t.errors().length
      await t.store('commandCenter', (s, command) => void s.rootCommand.subcommands.find((each) => each.id === command).execute?.(), id)
      // Most wait a moment, for the palette to be gone.
      await new Promise((resolve) => setTimeout(resolve, 170))
      await t.settle(20)
      assert.deepEqual(t.errors().slice(before), [], `${id} with ${where}`)
      await tidy()
      const front = await t.store('editor', (s) => s.currentFile.pathname || '')
      if (name && front !== at(name)) await reopen(name)
      if (!name && (await t.store('editor', (s) => s.tabs.length))) await closeAll()
    }
    // No command sends the writer to a web page (the original project's were out of date).
    assert.deepEqual(await t.win.evaluate(() => window.mtOutside.filter((target) => /^https?:/.test(target))), [])
  })

  test('afterwards a document opens, takes typing and saves', async () => {
    await open('doc.md')
    await t.setDocument('fresh\n')
    await t.caretAtEndOf('fresh')
    await t.type(' text')
    await t.store('editor', (s) => void s.SAVE(s.currentFile))
    await until(() => t.store('editor', (s) => s.currentFile.isSaved), 'saved')
    assert.equal(t.readFile('doc.md'), 'fresh text\n')
  })
}
