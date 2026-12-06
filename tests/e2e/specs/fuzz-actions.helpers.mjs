// Random editing sessions. Each seed opens a random document and does what a person
// might do to it, chosen at random: click somewhere, type text and markdown syntax,
// press Enter, Backspace, Tab and the arrows, select with Shift, a double or triple click
// or Select All, cut, copy and paste, apply formats and paragraph types from the menus,
// undo and redo. After each session:
//   - the renderer reported no error, the block tree is whole, and the editor still
//     shows the document;
//   - what the tab would save is what the editor holds;
//   - the saved file, opened, reads as the same document (rendered to the same HTML),
//     and saving it a second time changes nothing;
//   - undoing everything gives back the document as opened, and redoing it all gives
//     back the newest state.
// A failure names the seed and the actions, so it can be replayed:
//   MT_FUZZ_SEED=17 npm run test:e2e -- fuzz-actions
// MT_FUZZ_SESSIONS=200 runs more sessions (from MT_FUZZ_SEED, or 1). The sessions are
// shared out among the fuzz-actions-N spec files, which run side by side.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startWith } from './inline.helpers.mjs'
import { rng, randomMarkdown } from '../../fuzz/markdownGen.mjs'

const FIRST = Number(process.env.MT_FUZZ_SEED) || 1
const SESSIONS = Number(process.env.MT_FUZZ_SESSIONS) || (process.env.MT_FUZZ_SEED ? 1 : 48)
const STEPS = 20

const TEXT = ['word', ' ', 'two words', '**', '*', '_', '`', '~~', '$', '# ', '## ', '- ', '1. ', '> ',
  '[ ] ', '```', '$$', '|', '[link](', ')', '![', '<', '\\', ':smile:', 'ä', '日本', '---', '[^1]']
const KEYS = ['Enter', 'Enter', 'Backspace', 'Backspace', 'Delete', 'Tab', 'Shift+Tab', 'ArrowUp',
  'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Shift+Enter', 'Shift+ArrowRight',
  'Shift+ArrowLeft', 'Shift+ArrowDown', 'Shift+End', 'Shift+Home']
const FORMATS = ['strong', 'em', 'del', 'inline_code', 'inline_math', 'link', 'u', 'mark', 'sub', 'sup', 'clear']
// What a paste brings in when nothing was cut or copied yet (paste is plain text).
const PASTES = ['word', 'two\nlines', 'one\n\ntwo', '- a\n- b', '# head\ntext', '`code` and **bold**',
  '| a | b |\n|---|---|\n| 1 | 2 |', '```\ncode\n```', '> quote', '$x^2$', '1. one\n2. two']
const PARAGRAPHS = ['heading 1', 'heading 3', 'paragraph', 'upgrade heading', 'degrade heading', 'ul-bullet',
  'ol-order', 'ul-task', 'loose-list-item', 'pre', 'blockquote', 'mathblock', 'hr', 'front-matter',
  'reset-to-paragraph']

let t
let win
// Set when a session failed: the next one starts a new app, so that it does not begin
// in what the failure left behind (and a failure is the seed's own).
let failed = false

/** `promise`, or a failure if it takes longer than a step ever should. */
const inTime = (promise, what) =>
  Promise.race([
    promise,
    new Promise((resolve, reject) => setTimeout(() => reject(new Error(`${what} did not finish in 20 s`)), 20000).unref())
  ])

/** Send what a menu item sends. */
const menu = (channel, payload) =>
  t.app.evaluate(
    ({ BrowserWindow }, [name, value]) => BrowserWindow.getAllWindows()[0].webContents.send(name, value),
    [channel, payload]
  )

/** The markdown the tab holds (what a save writes) and the markdown the editor holds. */
const bothMarkdowns = () =>
  win.evaluate(() => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
    return {
      tab: pinia._s.get('editor').currentFile.markdown,
      editor: document.querySelector('#ag-editor-id').parentElement.muya.getMarkdown()
    }
  })

// The session's clipboard: cut and copy fill it, paste uses it. Not the system's, which
// the sessions running side by side would share.
let clipboard = ''

/** Send the editor a cut, copy or paste event carrying `text`; return what it left on it. */
const clipboardEvent = (type, text) =>
  win.evaluate(([type, text]) => {
    const clipboardData = new DataTransfer()
    if (text) clipboardData.setData('text/plain', text)
    const event = new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true })
    document.querySelector('#ag-editor-id').dispatchEvent(event)
    return clipboardData.getData('text/plain')
  }, [type, text])

/** Click a random point of a random block of text. */
const clickSomewhere = async (r) => {
  const blocks = win.locator('#ag-editor-id .ag-paragraph:visible')
  const count = await blocks.count()
  if (!count) return 'click: nothing to click'
  const index = r.int(0, count - 1)
  const box = await blocks.nth(index).boundingBox()
  if (!box || box.width < 2) return `click: block ${index} has no box`
  const x = Math.max(1, Math.floor(box.width * r.next()))
  const y = Math.max(1, Math.min(box.height - 1, 8))
  const clickCount = r.pick([1, 1, 1, 1, 2, 3])
  await blocks.nth(index).click({ position: { x, y }, clickCount, timeout: 2000 }).catch(() => {})
  return `click${clickCount > 1 ? ` x${clickCount}` : ''} block ${index} at ${x},${y}`
}

/**
 * Pick a random action: what to log, and a function that does it (logged first, so a
 * step that hangs is named). A click is chosen on the page, and names itself.
 */
const pickAction = (r) => {
  const kind = r.pick(['type', 'type', 'type', 'key', 'key', 'key', 'key', 'click', 'format', 'paragraph',
    'clipboard', 'undo', 'redo', 'selectAll'])
  switch (kind) {
    case 'type': {
      const text = r.pick(TEXT)
      return [`type ${JSON.stringify(text)}`, () => t.type(text)]
    }
    case 'key': {
      const key = r.pick(KEYS)
      return [`press ${key}`, () => t.press(key)]
    }
    case 'click':
      return ['click', clickSomewhere]
    case 'format': {
      const type = r.pick(FORMATS)
      return [`format ${type}`, () => menu('mt::editor-format-action', { type })]
    }
    case 'paragraph': {
      const type = r.pick(PARAGRAPHS)
      return [`paragraph ${type}`, () => menu('mt::editor-paragraph-action', { type })]
    }
    case 'clipboard': {
      const type = r.pick(['cut', 'copy', 'paste', 'paste'])
      if (type === 'paste') {
        const text = clipboard && r.next() < 0.5 ? clipboard : r.pick(PASTES)
        return [`paste ${JSON.stringify(text)}`, async () => { await clipboardEvent('paste', text) }]
      }
      return [type, async () => {
        clipboard = (await clipboardEvent(type)) || clipboard
        return `${type} (clipboard ${JSON.stringify(clipboard)})`
      }]
    }
    default:
      return [kind, () => menu('mt::editor-edit-action', kind)]
  }
}

/**
 * `markdown` as HTML, through the editor's own HTML export, without what does not
 * survive a save: empty paragraphs and quotes (markdown has no way to write them), and
 * blank lines at the ends of code.
 */
const renderHtml = (markdown) =>
  win.evaluate(async (text) => {
    const muya = document.querySelector('#ag-editor-id').parentElement.muya
    const kept = muya.markdown
    muya.markdown = text
    try {
      return (await muya.exportHtml())
        // Blank lines at the ends of code and front matter are trimmed on opening (a preference).
        .replace(/(<(?:pre|code)[^>]*>)\n+/g, '$1')
        .replace(/\n+(<\/(?:pre|code)>)/g, '$1')
        .replace(/(fnref|fn)\d+/g, '$1#')
        .replace(/>\s+</g, '><')
        .replace(/<p><\/p>|<blockquote><\/blockquote>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    } finally {
      muya.markdown = kept
    }
  }, markdown)

/**
 * Whether a paragraph has a line after its first that starts like a block (`# `, `- `,
 * `> `, a code fence). The editor shows such a line as text; a saved file reads it as
 * the block (a known difference, not checked here).
 */
const hasBlockSyntaxOnSoftLine = () =>
  win.evaluate(() => {
    const muya = document.querySelector('#ag-editor-id').parentElement.muya
    const BLOCK_START = /^ {0,3}(#{1,6}(\s|$)|>|`{3}|~{3}|[*+-](\s|$)|1[.)](\s|$)|<|([-*_] *){3,}$|=+ *$)/
    const walk = (blocks) =>
      blocks.some(
        (block) =>
          (block.functionType === 'paragraphContent' && block.text.split('\n').slice(1).some((line) => BLOCK_START.test(line))) ||
          walk(block.children || [])
      )
    return walk(muya.contentState.blocks)
  })

/**
 * What is wrong with the editor's block tree: containers left with nothing in them, task
 * items without their checkbox, and code blocks without their language line and code.
 */
const treeProblems = () =>
  win.evaluate(() => {
    const problems = []
    const walk = (block) => {
      const children = block.children || []
      if (/^(li|ul|ol|p|blockquote|h[1-6]|table|figure)$/.test(block.type) && !children.length) {
        problems.push(`empty ${block.type} ${block.key}`)
      }
      if (block.type === 'li' && block.listItemType === 'task' && children[0]?.type !== 'input') {
        problems.push(`task item ${block.key} without its checkbox`)
      }
      if (block.type === 'pre' && /^(fencecode|indentcode)$/.test(block.functionType)) {
        const kinds = children.map((child) => child.functionType || child.type).join()
        if (kinds !== 'languageInput,code') problems.push(`code ${block.key} holds ${kinds}`)
      }
      children.forEach(walk)
    }
    document.querySelector('#ag-editor-id').parentElement.muya.contentState.blocks.forEach(walk)
    return problems
  })

/** Undo or redo as far as the history goes; return the markdown then. */
const exhaust = async (action) => {
  const canStep = () =>
    win.evaluate((which) => {
      const { history } = document.querySelector('#ag-editor-id').parentElement.muya.contentState
      history.commitPending()
      return which === 'undo' ? history.index > 0 : history.index < history.stack.length - 1
    }, action)
  for (let i = 0; i < STEPS * 3 && (await canStep()); i++) {
    await menu('mt::editor-edit-action', action)
    await t.settle(30)
  }
  return t.markdown()
}

// Run the sessions whose place in the run is `shard` (1 to `shards`) counting round.
export const fuzzSessions = (shard, shards) => {
  const seeds = []
  for (let seed = FIRST; seed < FIRST + SESSIONS; seed++) {
    if ((seed - FIRST) % shards === shard - 1) seeds.push(seed)
  }
  if (!seeds.length) return
  const start = async () => {
    t = await startWith('Start.\n')
    win = t.win
  }
  before(start)
  after(() => t?.close())
  for (const seed of seeds) session(seed, start)
}

const session = (seed, start) =>
  test(`random editing session ${seed}`, async () => {
    if (failed) {
      failed = false
      await t.close().catch(() => {})
      await start()
    }
    failed = true
    await edit(seed)
    failed = false
  })

const edit = async (seed) => {
    const original = randomMarkdown(seed, { footnote: seed % 2 === 0 })
    clipboard = ''
    await t.openDocument(original)
    const opened = await t.markdown()
    const r = rng(seed * 7919)
    const log = []
    const errorsBefore = t.errors().length
    // The documents point at images that are not there; that is not the editor's error.
    const newErrors = () => t.errors().slice(errorsBefore).filter((line) => !/Failed to load resource/.test(line))
    const failWith = (message) => `${message}\nseed ${seed}, after:\n  ${log.join('\n  ')}\ndocument:\n${original}`

    log.push(await clickSomewhere(r))
    for (let step = 0; step < STEPS; step++) {
      try {
        const [what, run] = pickAction(r)
        log.push(what)
        await inTime((async () => {
          log[log.length - 1] = (await run(r)) || what
          await t.settle(30)
        })(), 'the last step')
      } catch (error) {
        throw new Error(failWith(error.message))
      }
      // A dialog (the table picker) or a float would swallow later keys; close it.
      if (await win.locator('.el-dialog:visible, .el-overlay-dialog:visible').count()) await t.press('Escape')
      // Checked after every step, so a failure names the step that caused it.
      assert.deepEqual(newErrors(), [], failWith('renderer errors'))
      assert.deepEqual(await treeProblems(), [], failWith('the block tree is broken'))
      const { tab, editor } = await bothMarkdowns()
      // The tab ends the text with newlines as the file did (a preference); the editor
      // writes one per trailing empty paragraph. An empty document is an empty file.
      const expected = editor.replace(/\n+$/, '\n')
      assert.equal(tab, expected === '\n' ? '' : expected, failWith('the tab holds other markdown than the editor'))
    }

    assert.ok(await win.locator('#ag-editor-id .ag-paragraph').count(), failWith('the editor is empty'))

    // After an undo there is something to redo: the newest state is past where the steps ended.
    const newest = await exhaust('redo')
    assert.equal(await exhaust('undo'), opened, failWith('undoing everything does not give back the document'))
    assert.equal(await exhaust('redo'), newest, failWith('redoing everything does not give back the edits'))

    const softLineSyntax = await hasBlockSyntaxOnSoftLine()
    const newestHtml = await renderHtml(newest)
    await t.openDocument(newest)
    const reopened = await t.markdown()
    if (!softLineSyntax) {
      assert.equal(await renderHtml(reopened), newestHtml, failWith('the saved file reads differently once opened'))
    }
    await t.openDocument(reopened)
    assert.equal(await t.markdown(), reopened, failWith('saving an opened file a second time changes it'))
    assert.deepEqual(newErrors(), [], failWith('renderer errors'))
}
