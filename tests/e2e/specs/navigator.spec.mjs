// The sidebar navigator: one tree of folders, files and each file's headings.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

let t
let win

const rowLabels = () => win.locator('.nav-row .label').allTextContents()
const row = (kind, text) => win.locator(`.nav-row.${kind}`, { hasText: text }).first()
// Distance from the top of the editor's scroll area to a heading.
const headingOffset = (text) => t.headingOffset(text)

before(async () => {
  t = await startApp({ open: ['kitchen-sink.md'] })
  win = t.win
})
after(() => t?.close())

test('shows folders, then files without their .md, with the open file unfolded one level into its headings', async () => {
  assert.deepEqual(await rowLabels(), [
    'archive',
    'projects',
    'kitchen-sink',
    'Kitchen sink',
    'Lists',
    'Code',
    'Table',
    'Math',
    '10-30-25',
    '10-9-25',
    '10-6-25',
    '9-25-25'
  ])
  assert.equal(await win.locator('.nav-row.file.current .label').textContent(), 'kitchen-sink')
})

test('there is one sidebar pane for files and headings, not two', async () => {
  assert.equal(await win.locator('.side-bar .left-column ul:not(.bottom) li').count(), 2)
})

// The heading the caret is in, or null.
const caretHeading = () => t.caretHeading()
const isInView = (text) => row('heading', text).evaluate((el) => el.classList.contains('in-view'))

test('clicking a heading scrolls the editor to it, puts the caret there and marks it in view', async () => {
  assert.ok((await headingOffset('Table')) > 400, 'the Table heading starts well down the page')
  await row('heading', 'Table').click()
  await until(async () => Math.abs((await headingOffset('Table')) - 30) < 8, 'Table heading at the top')
  await until(() => isInView('Table'), 'Table marked in view')
  assert.equal(await caretHeading(), 'Table')
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true, 'a jump is not an edit')
})

test('a heading too near the end to reach the top is still the one marked after jumping to it', async () => {
  // Sub-headings start folded: Deep heading sits under Math.
  await row('heading', 'Math').locator('.twisty').click()
  await row('heading', 'Deep heading').click()
  await until(() => isInView('Deep heading'), 'Deep heading marked in view')
  const offset = await headingOffset('Deep heading')
  assert.ok(offset > 60 && offset < 800, `heading is on screen but not at the top (${offset})`)
})

test('folding the heading in view moves the mark to the heading above it that still shows', async () => {
  await row('heading', 'Math').locator('.twisty').click()
  assert.ok(!(await rowLabels()).includes('Deep heading'))
  await until(() => isInView('Math'), 'Math marked in place of the folded Deep heading')
  await row('heading', 'Math').locator('.twisty').click()
  await until(() => isInView('Deep heading'), 'Deep heading marked again once it shows')
})

test('scrolling the editor moves the in-view mark to the section on screen', async () => {
  await win.locator('.text-editor .cm-scroller').evaluate((el) => (el.scrollTop = 0))
  await until(() => isInView('Kitchen sink'), 'first heading marked after scrolling to the top')
})

test('folding a heading hides its sub-headings without moving the editor', async () => {
  const scrollTop = () => win.locator('.text-editor .cm-scroller').evaluate((el) => el.scrollTop)
  const before = await scrollTop()
  await row('heading', 'Math').locator('.twisty').click()
  assert.ok(!(await rowLabels()).includes('Deep heading'))
  assert.equal(await scrollTop(), before)
  await row('heading', 'Math').locator('.twisty').click()
  assert.ok((await rowLabels()).includes('Deep heading'))
})

test('a heading typed in the editor appears in the outline', async () => {
  await t.caretAtEndOf('Final paragraph')
  await t.press('Enter')
  await t.type('## Brand new section')
  await until(async () => (await rowLabels()).includes('Brand new section'), 'new heading listed')
  // The file now has unsaved changes, which its row shows.
  assert.ok(await row('file', 'kitchen-sink').evaluate((el) => el.classList.contains('unsaved')))
})

test('the arrow of a closed file shows its headings without opening it', async () => {
  await row('file', '10-6-25').locator('.twisty').click()
  await until(async () => (await rowLabels()).includes('Hello'), 'headings read from disk')
  assert.equal(await t.store('editor', (s) => s.tabs.length), 1)
})

test('clicking a heading of a closed file opens the file at that heading', async () => {
  await row('file', '9-25-25').locator('.twisty').click()
  await row('heading', 'Head 2').click()
  await until(() => t.store('editor', (s) => s.currentFile.filename === '9-25-25.md'), 'file opened')
  await until(async () => (await caretHeading()) === 'Head 2', 'caret in the heading that was clicked')
})

test('switching files moves the unfolded outline to the new file', async () => {
  const labels = await rowLabels()
  assert.ok(labels.includes('Head 1'), 'the new current file shows its outline')
  assert.ok(!labels.includes('Lists'), 'the previous file folded up')
  assert.equal(await win.locator('.nav-row.file.current .label').textContent(), '9-25-25')
})

test('clicking a heading of another open tab switches to it and scrolls there', async () => {
  await row('file', 'kitchen-sink').locator('.twisty').click()
  await row('heading', 'Table').click()
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'kitchen-sink.md'), 'tab switched')
  await until(async () => Math.abs((await headingOffset('Table')) - 30) < 8, 'Table heading at the top')
})

test('collapse folds everything; unfold opens one more level per click', async () => {
  await win.locator('[data-action=collapse]').click()
  assert.deepEqual(await rowLabels(), [
    'archive', 'projects', 'kitchen-sink', '10-30-25', '10-9-25', '10-6-25', '9-25-25'
  ])
  await win.locator('[data-action=unfold]').click()
  const once = await until(async () => {
    const labels = await rowLabels()
    return labels.includes('misc-notes') && labels.includes('Kitchen sink') && labels
  }, 'first level unfolded')
  assert.ok(!once.includes('Lists'), 'second level still folded')
  await win.locator('[data-action=unfold]').click()
  await until(async () => (await rowLabels()).includes('Lists'), 'second level unfolded')
})

// What the sidebar's "New File" context-menu item does (a native menu a spec cannot click).
const startNamedFile = () =>
  t.store('project', (s) => s.START_CREATE({ dirname: s.projectTree.pathname, type: 'file' }))

test('the + button opens a note named for today, saved into the open folder', async () => {
  const today = await win.evaluate(() => {
    const d = new Date()
    return `${d.getMonth() + 1}-${d.getDate()}-${String(d.getFullYear()).slice(2)}`
  })
  const newNote = async (name) => {
    await win.locator('[data-testid=new-dated-note]').click()
    const saved = path.join(t.workspace, `${name}.md`)
    // It is saved at once, under the name it opens with.
    await until(() => fs.existsSync(saved), `${name}.md saved without a dialog`)
    await until(() => t.store('editor', (s) => s.currentFile.pathname), 'tab names its file')
    assert.equal(await t.store('editor', (s) => s.currentFile.filename), `${name}.md`)
    await until(
      () => win.evaluate(() => !!document.activeElement?.closest('.text-editor')),
      'editor focused on the new note'
    )
    return saved
  }
  const first = await newNote(today)
  await win.keyboard.type('a line for today')
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-ask-file-save'))
  await until(() => fs.readFileSync(first, 'utf8').includes('a line for today'), 'typed line saved')
  // A second note the same day takes the next number and leaves the first alone.
  await newNote(`${today} 2`)
  assert.match(fs.readFileSync(first, 'utf8'), /a line for today/)
  for (const name of [`${today} 2.md`, `${today}.md`]) {
    await t.store('editor', (s, name) => s.CLOSE_TAB(s.tabs.find((tab) => tab.filename === name)), name)
  }
  await t.settle()
})

test('a file named in the tree is created next to the others and opened', async () => {
  await win.locator('[data-action=collapse]').click()
  await startNamedFile()
  await win.locator('.nav-input').fill('fresh note')
  await win.keyboard.press('Enter')
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'fresh note.md'), 'new file opened')
  assert.ok(fs.existsSync(path.join(t.workspace, 'fresh note.md')))
  assert.ok((await rowLabels()).includes('fresh note'))
  // The new tab takes the keyboard focus; let that settle before the next test types.
  await until(
    () => win.evaluate(() => !!document.activeElement?.closest('.text-editor')),
    'editor focused on the new file'
  )
  await t.settle()
})

test('creating a file under a name that exists leaves the existing file alone', async () => {
  const target = path.join(t.workspace, '10-6-25.md')
  const original = fs.readFileSync(target, 'utf8')
  assert.ok(original.length > 0)
  await startNamedFile()
  await win.locator('.nav-input').fill('10-6-25')
  await win.keyboard.press('Enter')
  await win.waitForTimeout(400)
  assert.equal(fs.readFileSync(target, 'utf8'), original)
  await win.keyboard.press('Escape')
  await until(async () => (await win.locator('.nav-input').count()) === 0, 'input dismissed by Escape')
})

test('renaming a file in the tree renames it on disk and keeps its tab', async () => {
  await t.store('project', (s) => {
    const item = s.projectTree.files.find((file) => file.name === 'fresh note.md')
    s.CHANGE_ACTIVE_ITEM(item)
    s.renameCache = item.pathname
  })
  const input = win.locator('.nav-row input.rename')
  await input.waitFor()
  // The name is selected up to the extension, so typing replaces just the name.
  await win.keyboard.type('renamed note')
  await win.keyboard.press('Enter')
  await until(() => fs.existsSync(path.join(t.workspace, 'renamed note.md')), 'file renamed on disk')
  assert.ok(!fs.existsSync(path.join(t.workspace, 'fresh note.md')))
  await until(() => t.store('editor', (s) => s.currentFile.filename === 'renamed note.md'), 'tab follows the rename')
  // The entry is renamed in the tree at once, without waiting for the file watcher.
  assert.equal(await win.locator('.nav-section').count(), 0, 'the file never drops out of the project tree')
  assert.ok((await rowLabels()).includes('renamed note'))
  assert.equal(await t.store('editor', (s) => s.tabs.filter((tab) => /note\.md$/.test(tab.filename)).length), 1)
})

test('dragging a file onto a folder moves it there, and its tab follows', async () => {
  const from = await row('file', 'renamed note').boundingBox()
  const to = await row('folder', 'archive').boundingBox()
  await win.mouse.move(from.x + 60, from.y + 10)
  await win.mouse.down()
  await win.mouse.move(from.x + 70, from.y + 14, { steps: 3 })
  await win.mouse.move(to.x + 60, to.y + 10, { steps: 8 })
  await until(() => row('folder', 'archive').evaluate((el) => el.classList.contains('drop-target')), 'folder highlighted')
  await win.mouse.up()
  const moved = path.join(t.workspace, 'archive', 'renamed note.md')
  await until(() => fs.existsSync(moved), 'file moved on disk')
  await until(() => t.store('editor', (s, moved) => s.currentFile.pathname === moved, moved), 'tab points at the new path')
  // The folder that now holds the current file is unfolded to show it.
  await until(async () => (await win.locator('.nav-row.file.current .label').textContent()) === 'renamed note', 'row visible')
})

test('the close button on an open file closes its tab', async () => {
  const before = await t.store('editor', (s) => s.tabs.length)
  await row('file', 'renamed note').hover()
  await row('file', 'renamed note').locator('.tab-state').click()
  await until(async () => (await t.store('editor', (s) => s.tabs.length)) === before - 1, 'tab closed')
})

test('the sidebar keeps the width it was dragged to', async () => {
  const box = await win.locator('.side-bar .drag-bar').boundingBox()
  await win.mouse.move(box.x + 1, box.y + 200)
  await win.mouse.down()
  await win.mouse.move(box.x + 81, box.y + 200, { steps: 4 })
  await win.mouse.up()
  const dragged = (await win.locator('.side-bar').boundingBox()).width
  assert.ok(Math.abs(dragged - (box.x + 3 + 80)) < 3, `sidebar followed the drag (${dragged})`)

  // Fold the pane to its icon column and open it again.
  const filesIcon = win.locator('.side-bar .left-column ul:not(.bottom) li').first()
  await filesIcon.click()
  assert.ok((await win.locator('.side-bar').boundingBox()).width < 50)
  await filesIcon.click()
  assert.equal((await win.locator('.side-bar').boundingBox()).width, dragged)
})

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})

// Right-click `rowLocator` and choose the menu item `id` from the native context menu,
// which the main process shows: the test catches the menu there and clicks the item.
const chooseFromContextMenu = async (rowLocator, id) => {
  await t.app.evaluate(({ Menu }) => {
    globalThis.__mtLastMenu = null
    if (!Menu.prototype.__mtPopup) Menu.prototype.__mtPopup = Menu.prototype.popup
    Menu.prototype.popup = function () {
      globalThis.__mtLastMenu = this
    }
  })
  try {
    await rowLocator.click({ button: 'right' })
    await until(() => t.app.evaluate(() => Boolean(globalThis.__mtLastMenu)), 'the context menu')
    const clicked = await t.app.evaluate(({ BrowserWindow }, itemId) => {
      const item = globalThis.__mtLastMenu.items.find((each) => each.id === itemId)
      if (!item) return false
      item.click(undefined, BrowserWindow.getAllWindows()[0])
      return true
    }, id)
    assert.ok(clicked, `the context menu has no item ${id}`)
  } finally {
    await t.app.evaluate(({ Menu }) => {
      Menu.prototype.popup = Menu.prototype.__mtPopup
    })
  }
}

test('Copy Path in a sidebar entry\'s context menu puts its full path on the clipboard', async () => {
  await t.app.evaluate(({ clipboard }) => clipboard.writeText('nothing copied'))
  await chooseFromContextMenu(row('file', '10-9-25'), 'copyPathMenuItem')
  const copied = await until(async () => {
    const text = await t.app.evaluate(({ clipboard }) => clipboard.readText())
    return text !== 'nothing copied' && text
  }, 'the clipboard to change')
  assert.equal(fs.realpathSync(copied), fs.realpathSync(path.join(t.workspace, '10-9-25.md')))
})
