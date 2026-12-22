// The writer and another program working on the same files, with the app's own
// settings: what is typed is on disk a moment later, what the other program
// writes is on screen a moment later, and the page and the PDF follow both.
// MT_E2E_TIMINGS=1 prints how long each took.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { startApp, until } from '../harness.mjs'

const hasTex = ['latexmk', 'pdflatex', 'pdftotext'].every((name) => !spawnSync(name, ['-v']).error)

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex')
const page = (body) =>
  `<html><head><title>Post</title></head><body><h1 class="article-title">Post</h1><div class="body markup"><!-- marktext:body:begin sha256=${sha256(body)} -->${body}<!-- marktext:body:end --></div></body></html>`

let t
before(async () => {
  t = await startApp({
    files: {
      'typed.md': 'alpha\n',
      'both.md': 'First paragraph.\n\nMiddle paragraph.\n\nLast paragraph.\n',
      'atomic.md': 'start\n',
      'back.md': 'behind\n',
      'post.md': '---\nblog_html: site/post.html\n---\n# Post\n\nWords.\n',
      'site/post.html': page('<p>Words.</p>\n'),
      'paper/main.tex':
        '\\documentclass{article}\n\\begin{document}\nOpening words.\n\n\\input{chapter}\n\\cite{x}\n\\bibliographystyle{plain}\\bibliography{refs}\n\\end{document}\n',
      'paper/chapter.tex': 'Chapter words.\n',
      'paper/refs.bib': '@article{x, title={Old title}, author={Author, A.}, year=2020, journal={Journal}}\n'
    }
  })
})
after(() => t?.close())

const at = (name) => path.join(t.workspace, name)
const read = (name) => fs.readFileSync(at(name), 'utf8')
const writeInPlace = (name, text) => fs.writeFileSync(at(name), text)
// As editors and coding agents save: another file, put in the old one's place.
const replace = (name, text) => {
  fs.writeFileSync(at(`${name}.tmp`), text)
  fs.renameSync(at(`${name}.tmp`), at(name))
}
const tabOf = (name) =>
  t.store('editor', (s, file) => {
    const tab = s.tabs.find((other) => other.pathname === file)
    return tab && { markdown: tab.markdown, isSaved: tab.isSaved, notices: tab.notifications.length, latex: tab.latex && { ...tab.latex } }
  }, at(name))
const open = async (name) => {
  await t.app.evaluate(({ ipcMain, BrowserWindow }, file) => {
    ipcMain.emit('app-open-file-by-id', BrowserWindow.getAllWindows()[0].id, file)
  }, at(name))
  await until(() => t.store('editor', (s, file) => s.currentFile.pathname === file, at(name)), `${name} open`)
  await t.win.waitForSelector('.text-editor .cm-content')
  await t.settle()
}
const timed = async (what, check, timeout) => {
  const start = performance.now()
  await until(check, what, timeout)
  if (process.env.MT_E2E_TIMINGS) console.log(`TIMING ${what}: ${Math.round(performance.now() - start)} ms`)
}

test('what is typed is saved without asking for it', async () => {
  await open('typed.md')
  await t.caretAtEndOf('alpha')
  await t.type(' beta')
  await timed('typing on disk', () => read('typed.md') === 'alpha beta\n')
  await until(async () => (await tabOf('typed.md')).isSaved, 'the tab is saved')
})

test('a file written in place, or replaced, again and again is shown each time', async () => {
  await open('atomic.md')
  for (const [round, write] of [writeInPlace, replace, replace, writeInPlace, replace].entries()) {
    const text = `round ${round}\n`
    write('atomic.md', text)
    await timed(`outside change shown (${write.name})`, async () => (await t.win.innerText('.text-editor .cm-content')).includes(`round ${round}`))
    const tab = await tabOf('atomic.md')
    assert.deepEqual([tab.markdown, tab.isSaved, tab.notices], [text, true, 0])
  }
})

test('a tab in the background is kept up to date too', async () => {
  await open('back.md')
  await open('atomic.md')
  replace('back.md', 'ahead\n')
  await until(async () => (await tabOf('back.md')).markdown === 'ahead\n', 'the background tab')
})

test('typing while another program changes another paragraph keeps both, the caret where it was', async () => {
  await open('both.md')
  await t.caretAtEndOf('First paragraph.')
  await t.type(' Mine')
  replace('both.md', 'First paragraph.\n\nMiddle paragraph.\n\nLast paragraph. Theirs.\n')
  await t.type(' too.')
  const both = 'First paragraph. Mine too.\n\nMiddle paragraph.\n\nLast paragraph. Theirs.\n'
  await until(() => read('both.md') === both, 'both on disk')
  const tab = await until(async () => {
    const now = await tabOf('both.md')
    return now.isSaved && now
  }, 'saved')
  assert.deepEqual([tab.markdown, tab.notices], [both, 0])
  await t.type('!')
  assert.match(await t.markdown(), /^First paragraph\. Mine too\.!\n/)
  await until(() => read('both.md').includes('too.!'), 'the last letter on disk')
})

test('both changing one paragraph asks, and neither text is lost meanwhile', async () => {
  await t.type(' Again mine.')
  replace('both.md', read('both.md').replace('First', 'Their first'))
  await until(async () => (await tabOf('both.md')).notices === 1, 'the question')
  await new Promise((resolve) => setTimeout(resolve, 900))
  assert.match(read('both.md'), /^Their first paragraph/)
  assert.match((await tabOf('both.md')).markdown, /^First paragraph.*Again mine\./)
})

test('a blog page follows its note, whoever writes it', async () => {
  await open('post.md')
  replace('post.md', read('post.md').replace('Words.', 'Words from outside.'))
  await timed('page after an outside change', () => read('site/post.html').includes('<p>Words from outside.</p>'))
  await t.caretAtEndOf('Words from outside.')
  await t.type(' And mine.')
  await timed('page after typing', () => read('site/post.html').includes('Words from outside. And mine.'))
  assert.equal((await tabOf('post.md')).notices, 0)
})

test('a page name saved half typed asks nothing', async () => {
  replace('post.md', read('post.md').replace('site/post.html', 'site/other.html'))
  fs.writeFileSync(at('site/other.html'), page('<p>Words.</p>\n'))
  await until(async () => (await t.markdown()).includes('site/other.html'), 'reloaded')
  await t.settle()
  await t.caretAfter('site/other')
  await t.press('Backspace')
  await until(() => read('post.md').includes('site/othe.html'), 'saved half typed')
  await t.settle()
  assert.equal((await tabOf('post.md')).notices, 0)
  assert.equal(await t.win.locator('.blog-post-dialogs .el-dialog:visible').count(), 0)
  await t.type('r')
  await until(() => read('site/other.html').includes('And mine.'), 'the page named in the end is written')
})

test('the PDF follows files that are not open, and typing', { skip: !hasTex && 'TeX is not installed' }, async () => {
  const pdfHas = (text) => () =>
    fs.existsSync(at('paper/main.pdf')) &&
    spawnSync('pdftotext', [at('paper/main.pdf'), '-'], { encoding: 'utf8' }).stdout.replace(/\s+/g, ' ').includes(text)
  const idle = () => until(async () => {
    const { latex } = await tabOf('paper/main.tex')
    return latex && latex.pdf && !latex.building
  }, 'no build running', 60000)
  await open('paper/main.tex')
  await until(pdfHas('Old title'), 'the first PDF', 60000)
  await idle()

  replace('paper/chapter.tex', 'Chapter words from outside.\n')
  await timed('PDF after a chapter not open changed', pdfHas('words from outside'), 60000)
  await idle()
  writeInPlace('paper/refs.bib', read('paper/refs.bib').replace('Old title', 'New name'))
  await timed('PDF after the bibliography changed', pdfHas('New name'), 60000)
  await idle()

  const { revision } = (await tabOf('paper/main.tex')).latex
  await t.caretAtEndOf('Opening words.')
  await t.type(' Typed words.')
  await timed('PDF after typing', pdfHas('Typed words'), 60000)
  await idle()
  // Saved once and built once: the text is not built unsaved as well.
  await new Promise((resolve) => setTimeout(resolve, 600))
  assert.equal((await tabOf('paper/main.tex')).latex.revision, revision + 1)
})

test('half a command saved on its own does not take the page away', { skip: !hasTex && 'TeX is not installed' }, async () => {
  const { revision } = (await tabOf('paper/main.tex')).latex
  await t.type(' \\undefinedcommand')
  const { latex } = await until(async () => {
    const tab = await tabOf('paper/main.tex')
    return tab.isSaved && tab.latex.errors.length && !tab.latex.building && tab
  }, 'the build with the error', 60000)
  assert.equal(latex.revision, revision)
})

test('no renderer errors', () => {
  assert.deepEqual(t.logs.filter((line) => /pageerror|console\.error/.test(line)), [])
})
