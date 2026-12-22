// The document compared with a committed version: tints, level lines, the map,
// and typing on in the editor meanwhile.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const paragraph = (n) => `Paragraph ${n} says a few things about clouds, at a length that takes more than one row of the page to say, as paragraphs do in *these* notes.`
const FIRST = Array.from({ length: 40 }, (_, n) => paragraph(n))
const SECOND = FIRST.with(2, FIRST[2].replace('clouds', 'turbulence')).toSpliced(10, 1)
const NOW = SECOND.with(2, SECOND[2].replace('a few things', 'many things').replace('*these*', '**these**'))
  .toSpliced(6, 0, 'A new paragraph.', 'And one more, long enough that it wraps onto a second row when the window is shared with the old version of the text.')
  .toSpliced(25, 3)
const text = (paragraphs) => `# Notes\n\n${paragraphs.join('\n\n')}\n`

let t
const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: t.workspace, encoding: 'utf8' })
const at = (name) => path.join(t.workspace, name)
const send = (channel, ...args) =>
  t.app.evaluate(({ BrowserWindow }, [name, rest]) => BrowserWindow.getAllWindows()[0].webContents.send(name, ...rest), [channel, args])
const byId = (id) => t.win.locator(`[data-testid="${id}"]`)
const counts = async () => (await byId('diff-counts').textContent()).trim()
const open = async (name) => {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
  }, at(name))
  await until(() => t.store('editor', (s, file) => s.currentFile.pathname === file, at(name)), `${name} open`)
  await t.settle()
}

// For every line of the old version drawn on screen that the new one has too: how far apart the two stand.
const unevenness = () =>
  t.win.evaluate(() => {
    const read = (root) =>
      new Map([...document.querySelectorAll(`${root} .cm-line`)]
        .map((line) => [line.textContent, line.getBoundingClientRect().top])
        .filter(([words, top]) => /^Paragraph \d+/.test(words) && top > 80 && top < innerHeight - 20))
    const left = read('.editor-side > .text-editor')
    const right = read('.old-version')
    const shared = [...left].filter(([words]) => right.has(words))
    return { shared: shared.length, sizes: [left.size, right.size], worst: Math.max(0, ...shared.map(([words, top]) => Math.abs(top - right.get(words)))) }
  })
const isLevel = async (when) => {
  let last
  await until(async () => (last = await unevenness()).shared > 1 && last.worst < 1.5, `${when}: lines level`, 4000).catch((error) => {
    throw new Error(`${error.message} ${JSON.stringify(last)}`)
  })
}

before(async () => {
  t = await startApp({ files: { 'notes.md': text(FIRST), 'stray.md': 'never committed\n', 'paper.tex': 'One line.\n' }, size: { width: 1400, height: 850 } })
  git('init', '-q')
  git('add', 'notes.md', 'paper.tex')
  git('commit', '-q', '-m', 'First version')
  fs.writeFileSync(at('notes.md'), text(SECOND))
  git('commit', '-qam', 'Second version')
  fs.writeFileSync(at('notes.md'), text(NOW))
  await open('notes.md')
  await send('mt::compare-toggle')
  await byId('diff-counts').filter({ hasText: '+' }).waitFor()
  await t.settle()
})
after(() => t?.close())

test('the text is compared with the last commit, words and lines', async () => {
  assert.match(await counts(), /^\+\d+ −\d+$/)
  assert.deepEqual(await t.win.locator('.old-version .mt-diff-old-word').allTextContents().then((all) => all.join('|').includes('a few')), true)
  assert.ok((await t.win.locator('.editor-side > .text-editor .mt-diff-new').count()) >= 3)
  assert.ok((await t.win.locator('.old-version .mt-diff-gap').count()) >= 1, 'a gap stands for the added paragraphs')
  await t.shot('compare')
})

test('a change in hidden marks is on show', async () => {
  const line = t.win.locator('.editor-side > .text-editor .mt-diff-new').first()
  assert.match(await line.textContent(), /\*\*these\*\*/)
  assert.match(await t.win.locator('.old-version .mt-diff-old').first().textContent(), /\*these\*/)
})

test('equal lines stand level, at the top and after scrolling either side', async () => {
  await isLevel('at the top')
  for (const root of ['.editor-side > .text-editor', '.old-version']) {
    const box = await t.win.locator(root).boundingBox()
    await t.win.mouse.move(box.x + 200, box.y + 300)
    for (const by of [700, 900, 400, 3000, -1200, -500, -9000]) {
      await t.win.mouse.wheel(0, by)
      await t.settle()
      await isLevel(`${root} after ${by}`)
    }
  }
})

test('typing in the editor goes on, and the comparison follows', async () => {
  const before = await counts()
  await t.caretAtEndOf('And one more, long')
  await t.press('Enter')
  await t.type('Typed while comparing.')
  await until(async () => (await counts()) !== before, 'the counts change')
  assert.match(await t.markdown(), /Typed while comparing\.\n/)
  await isLevel('after typing')
  await send('mt::editor-edit-action', 'undo')
  await until(async () => !(await t.markdown()).includes('Typed while'), 'undone')
})

test('next and previous go from change to change', async () => {
  const caretLine = () =>
    t.win.evaluate(() => getSelection().anchorNode?.parentElement?.closest('.cm-line')?.textContent.slice(0, 14))
  await t.win.locator('.editor-side > .text-editor .cm-line').first().click()
  await byId('diff-next').click()
  await until(async () => (await caretLine()) === 'Paragraph 2 sa', 'the first change')
  await t.press('F7')
  await until(async () => /^A new paragra/.test(await caretLine()), 'the second')
  await t.press('Shift+F7')
  await until(async () => (await caretLine()) === 'Paragraph 2 sa', 'back at the first')
})

test('a click on the map goes there', async () => {
  await t.settle() // the jump before this has scrolled
  const map = await byId('change-map').boundingBox()
  const top = () => t.win.evaluate(() => document.querySelector('.editor-side > .text-editor .cm-scroller').scrollTop)
  const frame = await t.win.locator('.change-map-view').boundingBox()
  await t.win.mouse.click(map.x + 30, frame.y + frame.height + 40)
  await until(async () => (await top()) > 300, 'scrolled down', 3000).catch(async (error) => {
    throw new Error(`${error.message} ${JSON.stringify({ map, frame, now: await t.win.locator('.change-map-view').boundingBox(), top: await top() })}`)
  })
  await isLevel('after the click')
})

test('two commits can be compared, and the editor comes back', async () => {
  await byId('diff-old').selectOption({ index: 1 })
  await byId('diff-new').selectOption({ index: 1 })
  await until(async () => (await t.win.locator('.new-version .mt-diff-new-word').allTextContents()).includes('turbulence'), 'the second commit shown')
  await until(async () => (await counts()) === '+1 −3', 'its counts')
  await byId('diff-new').selectOption({ index: 0 })
  await byId('diff-old').selectOption({ index: 0 })
  await until(async () => !(await byId('diff-new-version').isVisible()), 'the editor again')
  await until(async () => (await t.win.locator('.editor-side > .text-editor .mt-diff-new').count()) >= 1, 'compared again')
})

test('a new commit becomes the one compared with', async () => {
  await t.store('editor', (s) => void s.SAVE(s.currentFile))
  await until(() => t.store('editor', (s) => s.currentFile.isSaved), 'saved')
  git('commit', '-qam', 'Third version')
  await t.win.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until(async () => (await counts()) === 'No differences', 'nothing differs')
  assert.match(await byId('diff-old').locator('option').first().textContent(), /Latest: .*Third version/)
})

test('other tabs: one never committed says so, a LaTeX file is compared', async () => {
  await open('stray.md')
  await until(async () => /not been committed/.test(await byId('diff-message').textContent()), 'said')
  await open('paper.tex')
  await t.caretAtEndOf('One line.')
  await t.type(' And another.')
  await until(async () => (await counts()) === '+1 −1', 'compared')
  await open('notes.md')
  await until(async () => (await counts()) === 'No differences', 'the notes again')
})

test('closing it leaves no trace in the editor, or in its undo', async () => {
  await t.caretAtEndOf('And one more, long')
  await t.type('x')
  await until(async () => (await counts()) !== 'No differences', 'a difference')
  await byId('diff-close').click()
  await until(async () => !(await byId('diff-pane').isVisible()), 'closed')
  assert.equal(await t.win.locator('[class*="mt-diff"]').count(), 0)
  await send('mt::editor-edit-action', 'undo')
  await until(async () => (await t.markdown()) === text(NOW), 'the text as it was')
})

test('there were no renderer errors along the way', () => {
  assert.deepEqual(t.errors(), [])
})
