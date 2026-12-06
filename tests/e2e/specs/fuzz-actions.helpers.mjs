// Random editing sessions. Each seed opens a random document and does what a person
// might do to it, chosen at random: click somewhere, type text and markdown syntax,
// press Enter, Backspace, Tab and the arrows, select with Shift, apply formats and
// paragraph types from the menus, undo and redo. After each session:
//   - the renderer reported no error, and the editor still shows the document;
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
const PARAGRAPHS = ['heading 1', 'heading 3', 'paragraph', 'upgrade heading', 'degrade heading', 'ul-bullet',
  'ol-order', 'ul-task', 'loose-list-item', 'pre', 'blockquote', 'mathblock', 'hr', 'front-matter',
  'reset-to-paragraph']

let t
let win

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
  await blocks.nth(index).click({ position: { x, y }, timeout: 2000 }).catch(() => {})
  return `click block ${index} at ${x},${y}`
}

const act = async (r) => {
  const kind = r.pick(['type', 'type', 'type', 'key', 'key', 'key', 'key', 'click', 'format', 'paragraph', 'undo', 'redo'])
  switch (kind) {
    case 'type': {
      const text = r.pick(TEXT)
      await t.type(text)
      return `type ${JSON.stringify(text)}`
    }
    case 'key': {
      const key = r.pick(KEYS)
      await t.press(key)
      return `press ${key}`
    }
    case 'click':
      return clickSomewhere(r)
    case 'format': {
      const type = r.pick(FORMATS)
      await menu('mt::editor-format-action', { type })
      return `format ${type}`
    }
    case 'paragraph': {
      const type = r.pick(PARAGRAPHS)
      await menu('mt::editor-paragraph-action', { type })
      return `paragraph ${type}`
    }
    default:
      await menu('mt::editor-edit-action', kind)
      return kind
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
  before(async () => {
    t = await startWith('Start.\n')
    win = t.win
  })
  after(() => t?.close())
  for (const seed of seeds) session(seed)
}

const session = (seed) =>
  test(`random editing session ${seed}`, async () => {
    const original = randomMarkdown(seed, { footnote: seed % 2 === 0 })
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
      log.push(await act(r))
      await t.settle(30)
      // A dialog (the table picker) or a float would swallow later keys; close it.
      if (await win.locator('.el-dialog:visible, .el-overlay-dialog:visible').count()) await t.press('Escape')
      // Checked after every step, so a failure names the step that caused it.
      assert.deepEqual(newErrors(), [], failWith('renderer errors'))
      const { tab, editor } = await bothMarkdowns()
      // The tab ends the text with newlines as the file did (a preference); the editor
      // writes one per trailing empty paragraph.
      assert.equal(tab, editor.replace(/\n+$/, '\n'), failWith('the tab holds other markdown than the editor'))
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
  })
