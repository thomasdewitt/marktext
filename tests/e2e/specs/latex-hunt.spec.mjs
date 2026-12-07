// Cases found in a review of the LaTeX layer with hidden marks: the buffer
// left alone by clicks and mode toggles, the caret walking through every
// offset of a line mixing the commands whose markup hides, composition beside
// a hidden \textbf{, typing into a group left open while builds run, and the
// selection and scroll of a .tex and a .md kept across tab switches, and the
// bytes a save writes for files that are not plain UTF-8 with LF. Each test
// states what should happen; the ones that fail are bugs still open.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SHORTCUT_MODIFIER, startApp, until } from '../harness.mjs'

// One line with every kind of markup that hides, nested, beside a formula and a citation.
const MIXED = String.raw`A \emph{a} \textbf{\emph{b}} {\em c} \texttt{d} \underline{e} \url{https://x.org} \verb|f| 5\% \href{https://y.org}{g} $h^2$ \cite{k1,k2} \section{T}`
// The same with nothing between: empty groups, adjacent groups, a formula and a citation touching them.
const TIGHT = String.raw`x\emph{}\textbf{\emph{y}}$z$\cite{k}{\em w}\verb|v|\url{}\%\&\textbf{}end`
const paragraph = (n) =>
  `Paragraph ${n} with \\emph{emphasis}, \\textbf{bold \\emph{nested} text}, a formula $x_${n}^2$ and \\cite{ref${n}} in it, more words to wrap the line.`
const LONG_TEX = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Start}',
  ...Array.from({ length: 160 }, (_, i) => [paragraph(i + 1), '']).flat(),
  '\\end{document}',
  ''
].join('\n')
const NOTE = ['# A note', '', ...Array.from({ length: 160 }, (_, i) => [`Note paragraph ${i + 1} with **bold**, *emphasis* and $y_${i}$ in it, more words to wrap.`, '']).flat()].join('\n')

// Files a save must write back byte for byte, apart from what was typed.
const ENCODED = {
  'crlf.tex': Buffer.from('\\documentclass{article}\r\n\\begin{document}\r\nHello \\emph{there}.\r\n\r\nEnd.\r\n\\end{document}\r\n'),
  'bom.tex': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('\\documentclass{article}\n\\begin{document}\nCafé \\textbf{déjà}.\n\nEnd.\n\\end{document}\n')]),
  'nofinal.tex': Buffer.from('\\documentclass{article}\n\\begin{document}\nHello.\n\nEnd.\n\\end{document}'),
  // inputenc's latin1, as older papers (and many European co-authors') are written.
  'latin1.tex': Buffer.from('\\documentclass{article}\n\\usepackage[latin1]{inputenc}\n\\begin{document}\nCafé à Zürich, \\emph{naïve}.\n\nEnd.\n\\end{document}\n', 'latin1')
}
// (A file with both CRLF and LF lines is made all one on save, by design: the tab says so when it opens.)
const HEADING = '\\documentclass{article}\n\\begin{document}\nSome \\textbf{bold} words.\n\nIntro text.\n\\end{document}\n'

let t
let win
let cdp

before(async () => {
  t = await startApp({
    open: ['note.md', 'mixed.tex', 'long.tex', 'heading.tex', ...Object.keys(ENCODED)],
    files: {
      ...ENCODED,
      'heading.tex': HEADING,
      'note.md': NOTE,
      'long.tex': LONG_TEX,
      'mixed.tex': `\\documentclass{article}\n\\usepackage{hyperref}\n\\begin{document}\n${MIXED}\n\n${TIGHT}\n\nEnd.\n\\end{document}\n`
    }
  })
  win = t.win
  cdp = await win.context().newCDPSession(win)
})
after(() => t?.close())

const front = async (name) => {
  await t.store('editor', (s, name) => s.UPDATE_CURRENT_FILE(s.tabs.find((tab) => tab.filename === name)), name)
  await until(() => t.store('editor', (s, name) => s.currentFile.filename === name, name), `${name} in front`)
  await t.settle()
}
const head = () => t.view((view) => view.state.selection.main.head)
const caretAt = async (offset) => {
  await t.view((view, at) => {
    view.dispatch({ selection: { anchor: at } })
    view.focus()
  }, offset)
  await t.settle()
}

// The text of the line on screen that contains `needle`.
const shown = (needle) =>
  win.evaluate((needle) => [...document.querySelectorAll('.text-editor .cm-line')].map((line) => line.textContent).find((text) => text.includes(needle)), needle)

// Where ArrowRight (or ArrowLeft) puts the caret, press by press, from `from` for `count` presses.
const walk = async (key, from, count) => {
  await caretAt(from)
  const seen = []
  for (let i = 0; i < count; i++) {
    await t.press(key)
    seen.push(await head())
  }
  return seen
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

// Each line, and a piece of it that is on screen with the marks hidden.
for (const [name, line, visible] of [['mixed', MIXED, 'https://x.org f'], ['tight', TIGHT, 'wv%&']]) {
  test(`ArrowRight and ArrowLeft step one character at a time through hidden LaTeX markup (${name} line)`, async () => {
    await front('mixed.tex')
    // With the caret elsewhere the line's markup is hidden: the walk crosses hidden spans.
    await t.caretAfter('End.')
    await t.settle()
    assert.ok((await shown(visible)).length < line.length - 40, 'the markup of the line is hidden')
    const from = (await t.markdown()).indexOf(line)
    const to = from + line.length
    assert.deepEqual(await walk('ArrowRight', from, line.length), range(from + 1, to))
    assert.deepEqual(await walk('ArrowLeft', to, line.length), range(from, to - 1).reverse())
  })
}

test('clicks on styled text, a formula, a citation and a link leave the .tex as it was', async () => {
  await front('mixed.tex')
  const before = await t.markdown()
  // The caret on another line, so every mark on the mixed line is hidden.
  await t.caretAfter('End.')
  for (const selector of ['.mt-strong', '.mt-em', '.mt-math', '.mt-chip', '.mt-link', '.mt-mono', '.mt-underline']) {
    const target = win.locator(`.cm-line ${selector}`).first()
    assert.equal(await target.count(), 1, `something on screen is ${selector}`)
    const box = await target.boundingBox()
    await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await t.settle()
    await t.caretAfter('End.')
    await t.settle()
  }
  assert.equal(await t.markdown(), before)
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true)
})

test('source code mode on and off leaves the .tex as it was', async () => {
  await front('mixed.tex')
  const before = await t.markdown()
  for (let i = 0; i < 2; i++) {
    await t.store('preferences', (s, on) => s.SET_MODE({ type: 'sourceCode', checked: on }), i === 0)
    await t.settle()
  }
  assert.equal(await t.markdown(), before)
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true)
})

// Compose `steps` one after another, as an input method shows them, then commit `text`.
const compose = async (steps, text) => {
  for (const step of steps) {
    await cdp.send('Input.imeSetComposition', { text: step, selectionStart: step.length, selectionEnd: step.length })
    await t.settle()
  }
  await cdp.send('Input.insertText', { text })
  await t.settle()
}

for (const [where, at] of [
  ['right after a hidden \\textbf{...}', '\\textbf{\\emph{b}}'],
  ['right before a hidden \\textbf{', 'A \\emph{a} '],
  ['inside a \\textbf{...} group', '\\textbf{\\emph{b']
]) {
  test(`composing ${where} writes the composed text once, there`, async () => {
    await front('mixed.tex')
    const before = await t.markdown()
    // From another line, as a writer would come to it: the marks hidden until the click.
    await t.caretAfter('End.')
    await t.settle()
    await t.caretAfter(at)
    await compose(['に', 'にほ', 'にほん', '日本'], '日本')
    assert.equal(await t.markdown(), before.replace(at, `${at}日本`))
    // Back to the file's text for the tests after this one.
    for (let i = 0; i < 2; i++) await t.press('Backspace')
    await t.settle()
    assert.equal(await t.markdown(), before)
  })
}

const undoUntil = async (text) => {
  for (let i = 0; i < 40 && (await t.markdown()) !== text; i++) {
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-edit-action', 'undo'))
    await t.settle()
  }
}

test('typing into a group left open, while builds run, writes exactly the keys typed', async () => {
  await front('mixed.tex')
  const before = await t.markdown()
  await until(() => t.store('editor', (s) => s.currentFile.latex && !s.currentFile.latex.building && s.currentFile.latex.ok), 'the first build', 60000)
  // Count the builds that start from here on.
  await win.evaluate(() => {
    const editor = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('editor')
    window.__builds = 0
    let was = false
    window.__buildWatch = setInterval(() => {
      const now = Boolean(editor.currentFile.latex && editor.currentFile.latex.building)
      if (now && !was) window.__builds++
      was = now
    }, 5)
  })
  await t.caretAtEndOf('End.')
  // A group with no closing brace: every build from here on fails.
  await t.type(' \\textbf')
  await t.type('{')
  // `{` pairs; take the pair's `}` away, as a writer leaving the group open would.
  await t.press('Delete')
  const words = [' open', ' group', ' typed', ' on', ' while', ' the', ' PDF', ' is', ' rebuilt']
  for (const word of words) {
    await t.type(word, { delay: 60 })
    // Longer than the pause after which a build starts.
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
  await t.settle()
  const typed = `End. \\textbf{${words.join('')}`
  const expected = before.replace('End.', typed)
  assert.equal(await t.markdown(), expected)
  assert.equal(await head(), expected.indexOf(typed) + typed.length)
  // A build of the open group reports back (it fails); the text is still what was typed.
  await until(() => t.store('editor', (s) => s.currentFile.latex && !s.currentFile.latex.building && !s.currentFile.latex.ok), 'a build of the open group', 60000)
  await t.settle()
  const builds = await win.evaluate(() => {
    clearInterval(window.__buildWatch)
    return window.__builds
  })
  assert.ok(builds >= 3, `builds ran while typing (${builds})`)
  assert.equal(await t.markdown(), expected)
  await undoUntil(before)
  assert.equal(await t.markdown(), before)
})

// The line at the top of the view, and the selection.
const place = () =>
  t.view((view) => {
    const top = view.lineBlockAtHeight(view.scrollDOM.scrollTop - view.documentTop + view.scrollDOM.getBoundingClientRect().top)
    const { anchor, head } = view.state.selection.main
    return { topLine: view.state.doc.lineAt(top.from).number, anchor, head }
  })

test('a .tex and a .md each keep their selection and scroll across tab switches', async () => {
  const set = async (name, word) => {
    await front(name)
    await t.view((view, word) => {
      const at = view.state.doc.toString().indexOf(word)
      view.dispatch({ selection: { anchor: at, head: at + word.length } })
      // A line well down the document at the top of the view.
      const line = view.state.doc.lineAt(at)
      view.dispatch({ effects: view.constructor.scrollIntoView(line.from, { y: 'start' }) })
      view.focus()
    }, word)
    await t.settle()
    return place()
  }
  const tex = await set('long.tex', 'Paragraph 120 with')
  const md = await set('note.md', 'Note paragraph 120 with')
  for (let round = 0; round < 3; round++) {
    await front('long.tex')
    assert.deepEqual(await place(), tex, `long.tex, round ${round + 1}`)
    await front('note.md')
    assert.deepEqual(await place(), md, `note.md, round ${round + 1}`)
  }
  for (const name of ['long.tex', 'note.md']) {
    await front(name)
    assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true, `${name} unchanged`)
  }
  assert.equal(fs.readFileSync(path.join(t.workspace, 'long.tex'), 'utf8'), LONG_TEX)
})

test('typing \\section{ for a new heading leaves the file formatted, and the heading too', async () => {
  await front('heading.tex')
  const errorsBefore = t.errors().length
  await t.caretAtEndOf('Intro text.')
  await t.press('Enter')
  // `{` pairs: for a moment the line is \section{}, a heading with no title yet.
  await t.type('\\section{')
  await t.settle()
  assert.ok((await t.markdown()).includes('\\section{}\n'))
  assert.equal(await win.locator('.text-editor .cm-line .mt-strong').count(), 1, 'the bold word is still bold')
  await t.type('Results')
  await t.settle()
  assert.ok((await t.markdown()).includes('\\section{Results}\n'))
  assert.equal(await win.locator('.text-editor .cm-line .mt-h1, .text-editor .cm-line .mt-h2').count(), 1, 'the new heading is styled')
  assert.deepEqual(t.errors().slice(errorsBefore), [])
  await undoUntil(HEADING)
  assert.equal(await t.markdown(), HEADING)
})

const save = async () => {
  await t.app.evaluate(
    ({ BrowserWindow }, modifiers) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]
      webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers })
      webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers })
    },
    [SHORTCUT_MODIFIER]
  )
  await until(() => t.store('editor', (s) => s.currentFile.isSaved), 'saved')
  // The write lands a moment after the tab is marked saved.
  await t.settle()
}
// Bytes shown one character each, so that a difference reads in the assertion.
const bytes = (buffer) => buffer.toString('latin1')
const onDisk = (name) => bytes(fs.readFileSync(path.join(t.workspace, name)))

for (const [name, original] of Object.entries(ENCODED)) {
  test(`${name}: a save writes the file's own bytes back, with only what was typed changed`, async () => {
    await front(name)
    // Typed at the end of "End." (the last line of nofinal.tex has no line ending).
    const at = original.indexOf('End.') + 'End.'.length
    const typed = Buffer.concat([original.subarray(0, at), Buffer.from('!'), original.subarray(at)])
    await t.caretAfter('End.')
    await t.type('!')
    await save()
    assert.equal(onDisk(name), bytes(typed), 'with "!" typed')
    await t.press('Backspace')
    await save()
    assert.equal(onDisk(name), bytes(original), 'with "!" taken away again')
  })
}

test('no renderer errors', () => {
  assert.deepEqual(t.errors(), [])
})
