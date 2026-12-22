// A real paper in the LaTeX layer: Thomas's STEAM manuscript, its sources and
// figures copied into the throwaway workspace (it is never built or edited
// where it lives). Opening it, scrolling end to end and clicking around should
// leave its bytes as they are and log no renderer error, and a key typed in it
// should show at once, also while the PDF is rebuilt. Skipped where the paper
// is not on disk; MT_E2E_PAPER names another folder with a main.tex.

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startApp, until } from '../harness.mjs'

const PAPER = process.env.MT_E2E_PAPER || path.join(os.homedir(), 'code-and-data', 'turbulon-model', 'paper')
const present = fs.existsSync(path.join(PAPER, 'main.tex'))

// The sources and figures only: no build output, no Python.
const sources = () => {
  const files = {}
  const take = (relative) => {
    files[relative] = fs.readFileSync(path.join(PAPER, relative))
  }
  for (const name of fs.readdirSync(PAPER)) if (/\.(tex|bib|cls|bst|cfg|sty)$/.test(name)) take(name)
  for (const dir of ['analysis-figs', 'concept-figs']) {
    if (!fs.existsSync(path.join(PAPER, dir))) continue
    for (const relative of fs.readdirSync(path.join(PAPER, dir), { recursive: true })) {
      if (/\.(pdf|png|jpe?g|eps)$/i.test(relative)) take(path.join(dir, relative))
    }
  }
  return files
}

let t
let win
let original
let opened

before(async () => {
  if (!present) return
  original = fs.readFileSync(path.join(PAPER, 'main.tex'))
  const started = Date.now()
  t = await startApp({ open: ['main.tex'], files: sources(), preferences: { autoSave: false } })
  opened = Date.now() - started
  win = t.win
})
after(() => t?.close())

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN
}
const summary = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  return { keys: sorted.length, median: +median(sorted).toFixed(1), p95: +at(0.95).toFixed(1), max: +sorted[sorted.length - 1].toFixed(1) }
}

// The time from each key down to the next animation frame, and the long tasks meanwhile.
const startMeasuring = () =>
  win.evaluate(() => {
    window.__latency = []
    window.__longTasks = []
    window.__onKey = () => {
      const down = performance.now()
      requestAnimationFrame(() => window.__latency.push(performance.now() - down))
    }
    window.addEventListener('keydown', window.__onKey, true)
    window.__longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__longTasks.push(Math.round(entry.duration))
    })
    window.__longTaskObserver.observe({ type: 'longtask' })
  })
const stopMeasuring = () =>
  win.evaluate(() => {
    window.removeEventListener('keydown', window.__onKey, true)
    window.__longTaskObserver.disconnect()
    return { latency: window.__latency, longTasks: window.__longTasks }
  })

// The figures the paper includes that are not in its folder (outside comments).
const missingFigures = () => {
  const text = original.toString('utf8')
  const missing = []
  for (const line of text.split('\n')) {
    const code = line.replace(/(^|[^\\])%.*/, '$1')
    for (const [, figure] of code.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}/g)) {
      const candidates = path.extname(figure) ? [figure] : ['.pdf', '.png', '.jpg', '.eps'].map((ext) => figure + ext)
      if (!candidates.some((name) => fs.existsSync(path.join(PAPER, name)))) missing.push(figure)
    }
  }
  return missing
}

const sameText = () => t.view((view) => view.state.doc.toString() === window.__original)

test('the paper opens as it is on disk, and builds with an error only for each figure missing from its folder and each error its .bib has', { skip: !present }, async () => {
  assert.equal(await t.markdown(), original.toString('utf8'))
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true)
  await t.view((view) => {
    window.__original = view.state.doc.toString()
  })
  const buildStarted = Date.now()
  const latex = await until(
    () => t.store('editor', (s) => s.currentFile.latex && !s.currentFile.latex.building && s.currentFile.latex.revision > 0 && { ok: s.currentFile.latex.ok, errors: s.currentFile.latex.errors.filter((e) => !e.bibliography).map((e) => `${e.line}: ${e.message}`), bibliography: s.currentFile.latex.errors.filter((e) => e.bibliography).map((e) => `${e.line}: ${e.message}`) }),
    'the first build',
    300000
  )
  console.log(`# paper: opened in ${opened} ms; first build reported ${Date.now() - buildStarted} ms after the editor showed; ${JSON.stringify(latex)}`)
  const missing = missingFigures()
  // A .bib error (a repeated entry, say) is the paper's own; it is placed in the
  // .bib and does not count against the build, which is fine only with neither.
  assert.equal(latex.ok, missing.length === 0 && latex.bibliography.length === 0)
  latex.bibliography.forEach((error) => assert.match(error, /BibTeX/))
  assert.equal(latex.errors.length, missing.length, JSON.stringify(latex.errors))
  missing.forEach((figure, i) => assert.ok(latex.errors[i].includes(figure), `${latex.errors[i]} names ${figure}`))
})

test('scrolling the paper end to end and clicking around leaves its text as it was', { skip: !present }, async () => {
  // A seeded sequence of places to click, the same on every run.
  let seed = 7
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  await startMeasuring()
  const scroller = await win.locator('.text-editor .cm-scroller').boundingBox()
  let steps = 0
  let clicks = 0
  for (;;) {
    const { top, max } = await t.view((view) => ({ top: view.scrollDOM.scrollTop, max: view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight }))
    if (top >= max - 2 || steps >= 800) break
    await win.mouse.move(scroller.x + scroller.width / 2, scroller.y + scroller.height / 2)
    await win.mouse.wheel(0, 700)
    await t.settle(60)
    const content = await win.locator('.text-editor .cm-content').boundingBox()
    for (let k = 0; k < 2; k++) {
      const x = content.x + 8 + random() * (Math.min(content.width, scroller.x + scroller.width - content.x) - 16)
      const y = scroller.y + 8 + random() * (scroller.height - 16)
      // Now and then the click that shows the place in the PDF.
      const sync = random() < 0.1
      if (sync) await win.keyboard.down(modifier)
      await win.mouse.click(x, y)
      if (sync) await win.keyboard.up(modifier)
      clicks++
    }
    await t.settle(60)
    assert.equal(await sameText(), true, `the text after scroll step ${steps + 1}`)
    steps++
  }
  // And back to the top, a page at a time.
  for (let i = 0; i < steps; i++) {
    await win.mouse.wheel(0, -700)
    await t.settle(30)
  }
  const { longTasks } = await stopMeasuring()
  console.log(`# paper: ${steps} scroll steps, ${clicks} clicks; long tasks ${JSON.stringify(longTasks)}`)
  assert.ok(steps > 20, `the paper is long enough to scroll (${steps} steps)`)
  assert.equal(await sameText(), true)
  assert.equal(await t.store('editor', (s) => s.currentFile.isSaved), true)
  assert.ok(fs.readFileSync(path.join(t.workspace, 'main.tex')).equals(original), 'the file on disk is unchanged')
})

// Undo from the Edit menu until the text is the paper's again.
const undoAll = async () => {
  for (let i = 0; i < 400 && !(await sameText()); i++) {
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('mt::editor-edit-action', 'undo'))
    await t.settle(30)
  }
}

test('a key typed in the paper shows within a frame or two, also while the PDF is rebuilt', { skip: !present }, async () => {
  // Three places: the middle of the longest line, the abstract, and the line with the most formulas.
  const places = await t.view((view) => {
    const doc = view.state.doc
    let longest = 1
    let mathiest = 1
    let abstract = 0
    for (let n = 1; n <= doc.lines; n++) {
      const text = doc.line(n).text
      if (text.length > doc.line(longest).text.length) longest = n
      if ((text.match(/\$/g) || []).length > (doc.line(mathiest).text.match(/\$/g) || []).length) mathiest = n
      if (abstract === 0 && text.includes('\\begin{abstract}')) abstract = -1
      else if (abstract === -1 && text.length > 100) abstract = n
    }
    // After a space near the middle of the line, so typing makes a new word.
    const middle = (n) => {
      const line = doc.line(n)
      const space = line.text.indexOf(' ', Math.floor(line.text.length / 2))
      return { line: n, length: line.text.length, at: line.from + (space < 0 ? line.text.length : space + 1) }
    }
    return { longest: middle(longest), abstract: middle(Math.max(1, abstract)), mathiest: middle(mathiest) }
  })
  // Count the builds that start while typing.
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
  const results = {}
  for (const [name, place] of Object.entries(places)) {
    await t.view((view, at) => {
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
      view.focus()
    }, place.at)
    await t.settle()
    await startMeasuring()
    // Bursts with pauses longer than the wait before a build, so builds run between and during them.
    for (const word of ['cascade ', 'scaling ', 'turbulon ', 'eddies ', 'spectra ']) {
      await win.keyboard.type(word, { delay: 70 })
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
    const { latency, longTasks } = await stopMeasuring()
    results[name] = { line: place.line, length: place.length, ...summary(latency), longTasks }
    await undoAll()
    assert.equal(await sameText(), true, `the text after undoing the typing at ${name}`)
  }
  const builds = await win.evaluate(() => {
    clearInterval(window.__buildWatch)
    return window.__builds
  })
  console.log(`# paper typing (${builds} builds meanwhile): ${JSON.stringify(results)}`)
  assert.ok(builds >= 3, `builds ran while typing (${builds})`)
  for (const [name, result] of Object.entries(results)) {
    assert.ok(result.median <= 25 && result.max <= 50, `${name}: ${JSON.stringify(result)}`)
  }
})

test('the paper on disk is byte for byte as it was, and no renderer errors', { skip: !present }, async () => {
  assert.equal(await sameText(), true)
  assert.ok(fs.readFileSync(path.join(t.workspace, 'main.tex')).equals(original))
  assert.deepEqual(t.errors(), [])
})
