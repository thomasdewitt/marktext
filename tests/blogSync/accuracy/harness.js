// The blog sync accuracy harness: render notes to their pages the way "Export
// as Blog Post" does, click on words of the page and reveal places of the
// note, and check where sync lands (src/common/blogSync/).
//
// What a word's right answer is comes from an oracle that uses neither the
// matcher nor its fold: the note is rendered again with that one word
// replaced by a token no page holds, and the token found in the new page.
// When the rest of the page reads exactly as before, the text the token
// stands in for is the word's text on the page, and (when it is the same
// characters) each of its characters is the note's. Words the replacement
// changes the page around (a list number, a label an \eqref names, a word in
// a link's destination) are not graded.
//
// A page click is made at a character boundary of a traced word: the click
// context is read from the page (page.js), and `noteIndexOfClick` gives the
// note's index. A reveal starts at the same boundary in the note:
// `noteContextAt` and `pageIndexOfContext`. Each is graded twice: against the
// note the page was made from, and against the note edited since (words
// inserted and deleted away from the word), as the live buffer is between
// saves.

import katex from 'katex'
import marked from '../../../src/muya/lib/parser/marked'
import { collectEqLabelsFromTex, resolveEquation } from '../../../src/muya/lib/utils/eqLabels'
import { extractFrontmatter, resolveBlogPost } from '../../../src/muya/lib/utils/blogPostTemplate'
import { foldPlain, PLACEHOLDER } from '../../../src/common/latex/syncMatch'
import { contextAtIndex, indexAtPoint, pointAtIndex, readPage } from '../../../src/common/blogSync/page'
import { noteContextAt, noteIndexOfClick, pageIndexOfContext } from '../../../src/common/blogSync/match'
import { parseHtml } from '../../blogPreview/htmlNodes'

// A small seeded generator, so a run can be repeated.
export const random = (seed) => {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

// --- Rendering, as ExportHtml.renderBlogPostBody does (without the DOM) -----

const katexCache = new Map()
const renderMath = (tex, displayMode) => {
  const key = `${displayMode ? 'D' : 'I'}${tex}`
  let html = katexCache.get(key)
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode })
    } catch {
      html = null
    }
    if (katexCache.size > 20000) katexCache.clear()
    katexCache.set(key, html)
  }
  return html
}

const EMOJI = { smile: '😄', rocket: '🚀', tada: '🎉' }

/** The page title and article body for `markdown`. */
export const renderPost = (markdown) => {
  const { meta, body } = extractFrontmatter(markdown)
  const eqLabels = new Map()
  let counter = 0
  marked(body, {
    mathRenderer: (math, displayMode) => {
      if (displayMode) counter = collectEqLabelsFromTex(math, eqLabels, counter)
      return ' '
    }
  })
  const html = marked(body, {
    eqLabels,
    superSubScript: false,
    footnote: true,
    isGitlabCompatibilityEnabled: false,
    highlight: (code) => code,
    emojiRenderer: (emoji) => EMOJI[emoji] || `:${emoji}:`,
    mathRenderer: (math, displayMode) => {
      const resolved = resolveEquation(math, eqLabels, { injectTag: displayMode })
      const rendered = renderMath(resolved, displayMode)
      if (rendered !== null) return rendered
      return displayMode ? `<pre class="multiple-math invalid">\n${math}</pre>\n` : `<span class="inline-math invalid" title="invalid math">${math}</span>`
    },
    tocRenderer: () => ''
  })
  const { title, body: postBody } = resolveBlogPost(meta, html)
  return { title, body: postBody }
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Entities a page may carry from the note (marked passes them through) and
// KaTeX writes, beyond the few htmlNodes.js decodes.
const NAMED = { nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', eacute: 'é', times: '×', deg: '°', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', copy: '©' }
const decodeNamed = (node) => {
  if (node.nodeType === 3) node.nodeValue = node.nodeValue.replace(/&([a-z]+);/g, (m, name) => NAMED[name] || m)
  for (const child of node.childNodes || []) decodeNamed(child)
  return node
}

/** The page's title and article elements, as stub DOM nodes (tests/blogPreview/htmlNodes.js). */
export const pageElements = (markdown) => {
  const { title, body } = renderPost(markdown)
  const root = decodeNamed(parseHtml(`<h1 class="article-title">${escapeHtml(title || '')}</h1>${body}`))
  return root.childNodes.filter((n) => n.nodeType === 1)
}

// --- The oracle ----------------------------------------------------------------

const TOKEN = 'qzjxvq'
const WORD = /[\p{L}\p{N}]+/gu

// What a word of the note is in: its construct, from the line it is on.
const classify = (text, start) => {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  const line = text.slice(lineStart, text.indexOf('\n', start) === -1 ? text.length : text.indexOf('\n', start))
  const before = text.slice(0, start)
  const dollars = (before.slice(Math.max(0, before.lastIndexOf('\n\n'))).match(/(?<!\\)\$/g) || []).length
  const fences = (before.match(/^ {0,3}(```|~~~)/gm) || []).length
  if (fences % 2 === 1) return 'code'
  if (dollars % 2 === 1) return 'math'
  if (/`[^`]*$/.test(text.slice(lineStart, start)) && (line.slice(start - lineStart).match(/`/g) || []).length % 2 === 1) return 'code'
  if (/^ {0,3}#{1,6}\s/.test(line)) return 'heading'
  if (/^\s*\|/.test(line)) return 'table'
  if (/^\s*>/.test(line)) return 'quote'
  if (/^\s*([-*+]|\d+[.)])\s/.test(line)) return 'list'
  if (/^\[\^[^\]]+\]:/.test(line)) return 'footnote'
  if (/^title:/.test(line)) return 'title'
  return 'text'
}

/**
 * Where on the page the note's word at [start, end) is, by rendering the
 * note with the word replaced. null when the replacement changes the page
 * elsewhere, or the token is not shown.
 *
 * @returns {{page: number, length: number, exact: boolean} | null} The
 *   page text index of the word's text, its length, and `exact` when it is
 *   the word's characters one for one.
 */
export const traceWord = (markdown, pageText, start, end) => {
  const swapped = markdown.slice(0, start) + TOKEN + markdown.slice(end)
  let text
  try {
    text = readPage(pageElements(swapped)).text
  } catch {
    return null
  }
  const at = text.indexOf(TOKEN)
  if (at === -1 || text.indexOf(TOKEN, at + 1) !== -1) return null
  const prefix = text.slice(0, at)
  const suffix = text.slice(at + TOKEN.length)
  if (!pageText.startsWith(prefix) || !pageText.endsWith(suffix) || pageText.length < prefix.length + suffix.length) return null
  const middle = pageText.slice(prefix.length, pageText.length - suffix.length)
  const word = markdown.slice(start, end)
  if (foldPlain(middle).folded !== foldPlain(word).folded) return null
  return { page: prefix.length, length: middle.length, exact: middle === word }
}

// --- Edits made since the page was saved ------------------------------------

const FILLER = ['meanwhile', 'notably', 'however', 'indeed', 'roughly', 'cloud']

// The note as edited since the page was saved: a few words inserted and
// deleted at least `margin` characters from [start, end), one 30 to 200
// characters from it, and a new paragraph of about 1500 characters
// elsewhere. With a function from old indices to new ones.
const editNote = (text, start, end, rand, edits = 3, margin = 300) => {
  const changes = []
  const all = [...text.matchAll(/(?<=[ \n])[a-z]{3,}(?= )/g)]
  const far = all.filter((m) => m.index + m[0].length < start - margin || m.index > end + margin)
  const near = all.filter((m) => (m.index + m[0].length < start - 30 && m.index > start - 200) || (m.index > end + 30 && m.index < end + 200))
  const filler = () => FILLER[Math.floor(rand() * FILLER.length)]
  const edit = (m) => {
    if (rand() < 0.5) changes.push({ at: m.index, remove: m[0].length + 1, insert: '' })
    else changes.push({ at: m.index, remove: 0, insert: `${filler()} ` })
  }
  for (let n = 0; n < edits && far.length; n++) edit(far.splice(Math.floor(rand() * far.length), 1)[0])
  if (near.length) edit(near[Math.floor(rand() * near.length)])
  const breaks = [...text.matchAll(/\n\n(?=[A-Za-z])/g)].filter((m) => m.index < start - margin || m.index > end + margin)
  if (breaks.length) {
    const words = Array.from({ length: 200 }, filler).join(' ')
    changes.push({ at: breaks[Math.floor(rand() * breaks.length)].index + 2, remove: 0, insert: `${words[0].toUpperCase()}${words.slice(1)}.\n\n` })
  }
  // Apply from the end, so each change's index is still the original text's.
  changes.sort((a, b) => b.at - a.at)
  let edited = text
  for (const c of changes) edited = edited.slice(0, c.at) + c.insert + edited.slice(c.at + c.remove)
  const map = (index) => {
    let shift = 0
    for (const c of changes) if (c.at < index) shift += c.insert.length - c.remove
    return index + shift
  }
  return { text: edited, map }
}

// --- Grading -----------------------------------------------------------------

// Two carets between the same two letters (only spaces or punctuation
// between them) are the same place to the reader.
const LETTER = /[\p{L}\p{N}]/u
const samePlace = (text, a, b) => a === b || !LETTER.test(text.slice(Math.min(a, b), Math.max(a, b)))

const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1).padStart(6) + '%' : '      -')

/**
 * Grade sync on one note.
 *
 * @param {string} markdown
 * @param {{samples?: number, seed?: number, misses?: boolean}} [options]
 */
export const gradeNote = (markdown, { samples = 300, seed = 1, misses = false } = {}) => {
  const rand = random(seed)
  const page = readPage(pageElements(markdown))
  const words = [...markdown.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  // Shuffle, then trace until enough are placed.
  for (let i = words.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[words[i], words[j]] = [words[j], words[i]]
  }
  const rows = new Map()
  const row = (kind) => {
    if (!rows.has(kind)) rows.set(kind, { n: 0, clickWord: 0, clickExact: 0, revealWord: 0, revealExact: 0, editedClick: 0, editedReveal: 0 })
    return rows.get(kind)
  }
  const missed = []
  let traced = 0
  let untraced = 0
  let clickTime = 0
  let revealTime = 0
  let points = 0
  let pointsOk = 0
  for (const { start, end } of words) {
    if (traced >= samples) break
    const trace = traceWord(markdown, page.text, start, end)
    if (!trace) {
      untraced++
      continue
    }
    traced++
    const kind = classify(markdown, start)
    const r = row(kind)
    r.n++
    const len = end - start
    // A boundary in the word: one for one, any; otherwise its start.
    const k = trace.exact ? Math.floor(rand() * (len + 1)) : 0
    const pageAt = trace.page + k
    const noteAt = start + k

    // The page point round trip the preload makes.
    const point = pointAtIndex(page, pageAt)
    points++
    if (point && indexAtPoint(page, point.node, point.offset) === pageAt) pointsOk++
    else if (point && pageAt === trace.page + trace.length) pointsOk++ // the end of a text node is the next one's start

    // Page → note.
    let t = performance.now()
    const context = contextAtIndex(page, pageAt)
    const hit = noteIndexOfClick(markdown, context)
    clickTime += performance.now() - t
    const inWord = hit && hit.index >= start && hit.index <= end
    if (inWord) r.clickWord++
    if (hit && (trace.exact ? samePlace(markdown, hit.index, noteAt) : inWord)) r.clickExact++
    else if (misses && missed.length < 40) missed.push({ way: 'click', kind, word: markdown.slice(start, end), k, got: hit && markdown.slice(Math.max(0, hit.index - 20), hit.index) + '|' + markdown.slice(hit.index, hit.index + 20), want: markdown.slice(Math.max(0, noteAt - 20), noteAt) + '|' + markdown.slice(noteAt, noteAt + 20) })

    // Note → page.
    t = performance.now()
    const back = pageIndexOfContext(page, noteContextAt(markdown, noteAt))
    revealTime += performance.now() - t
    const onWord = back && back.index >= trace.page && back.index <= trace.page + trace.length
    if (onWord) r.revealWord++
    if (back && (trace.exact ? samePlace(page.text, back.index, pageAt) : onWord)) r.revealExact++
    else if (misses && missed.length < 40) missed.push({ way: 'reveal', kind, word: markdown.slice(start, end), k, got: back && page.text.slice(Math.max(0, back.index - 20), back.index) + '|' + page.text.slice(back.index, back.index + 20), want: page.text.slice(Math.max(0, pageAt - 20), pageAt) + '|' + page.text.slice(pageAt, pageAt + 20) })

    // The same against the note edited since the page was saved.
    const edited = editNote(markdown, start, end, rand)
    const editedHit = noteIndexOfClick(edited.text, context)
    if (editedHit && samePlace(edited.text, editedHit.index, edited.map(noteAt))) r.editedClick++
    const editedBack = pageIndexOfContext(page, noteContextAt(edited.text, edited.map(noteAt)))
    if (editedBack && samePlace(page.text, editedBack.index, pageAt)) r.editedReveal++
  }

  // Footnote numbers and pictures: the k-th on the page is the k-th in the note.
  const generated = { n: 0, click: 0, reveal: 0 }
  const placeholdersOnPage = []
  for (let i = page.text.indexOf(PLACEHOLDER); i !== -1; i = page.text.indexOf(PLACEHOLDER, i + 1)) placeholdersOnPage.push(i)
  const inNote = [...markdown.matchAll(/!\[(?:\\.|[^\]\\])*\]\([^)]*\)|<img\b[^>]*>|\[\^[^\]\s]+\](?!:)/g)].map((m) => m.index)
  if (placeholdersOnPage.length === inNote.length) {
    for (let n = 0; n < inNote.length; n++) {
      generated.n++
      const hit = noteIndexOfClick(markdown, contextAtIndex(page, placeholdersOnPage[n]))
      if (hit && hit.index === inNote[n]) generated.click++
      else if (misses && missed.length < 60) missed.push({ way: 'click generated', got: hit && markdown.slice(Math.max(0, hit.index - 20), hit.index) + '|' + markdown.slice(hit.index, hit.index + 20), want: markdown.slice(Math.max(0, inNote[n] - 20), inNote[n]) + '|' + markdown.slice(inNote[n], inNote[n] + 20) })
      const back = pageIndexOfContext(page, noteContextAt(markdown, inNote[n]))
      if (back && back.index === placeholdersOnPage[n]) generated.reveal++
      else if (misses && missed.length < 60) missed.push({ way: 'reveal generated', got: back && page.text.slice(Math.max(0, back.index - 20), back.index) + '|' + page.text.slice(back.index, back.index + 20), want: page.text.slice(Math.max(0, placeholdersOnPage[n] - 20), placeholdersOnPage[n]) + '|' + page.text.slice(placeholdersOnPage[n], placeholdersOnPage[n] + 20) })
    }
  }

  return { rows, traced, untraced, generated, points, pointsOk, clickMs: clickTime / Math.max(1, traced), revealMs: revealTime / Math.max(1, traced), missed }
}

/** Add one note's grades to a running total. */
export const addGrades = (total, grades) => {
  if (!total) total = { rows: new Map(), traced: 0, untraced: 0, generated: { n: 0, click: 0, reveal: 0 }, points: 0, pointsOk: 0, clickMs: 0, revealMs: 0, notes: 0, missed: [] }
  for (const [kind, r] of grades.rows) {
    const t = total.rows.get(kind) || { n: 0, clickWord: 0, clickExact: 0, revealWord: 0, revealExact: 0, editedClick: 0, editedReveal: 0 }
    for (const key of Object.keys(t)) t[key] += r[key]
    total.rows.set(kind, t)
  }
  total.traced += grades.traced
  total.untraced += grades.untraced
  for (const key of ['n', 'click', 'reveal']) total.generated[key] += grades.generated[key]
  total.points += grades.points
  total.pointsOk += grades.pointsOk
  total.clickMs += grades.clickMs
  total.revealMs += grades.revealMs
  total.notes++
  total.missed.push(...grades.missed)
  return total
}

/** The grades as a table. */
export const report = (name, g) => {
  const notes = g.notes || 1
  const lines = [
    `${name}: ${g.traced} words traced (${g.untraced} not); click ${(g.clickMs / notes).toFixed(1)} ms, reveal ${(g.revealMs / notes).toFixed(1)} ms on average`,
    '                 words  click: word   exact  reveal: word   exact   edited note: click  reveal'
  ]
  const all = { n: 0, clickWord: 0, clickExact: 0, revealWord: 0, revealExact: 0, editedClick: 0, editedReveal: 0 }
  for (const [kind, r] of [...g.rows].sort((a, b) => b[1].n - a[1].n)) {
    for (const key of Object.keys(all)) all[key] += r[key]
    lines.push(`  ${kind.padEnd(12)} ${String(r.n).padStart(6)}      ${pct(r.clickWord, r.n)} ${pct(r.clickExact, r.n)}       ${pct(r.revealWord, r.n)} ${pct(r.revealExact, r.n)}             ${pct(r.editedClick, r.n)} ${pct(r.editedReveal, r.n)}`)
  }
  lines.push(`  ${'all'.padEnd(12)} ${String(all.n).padStart(6)}      ${pct(all.clickWord, all.n)} ${pct(all.clickExact, all.n)}       ${pct(all.revealWord, all.n)} ${pct(all.revealExact, all.n)}             ${pct(all.editedClick, all.n)} ${pct(all.editedReveal, all.n)}`)
  lines.push(`  footnote numbers and pictures: ${g.generated.n}, click ${pct(g.generated.click, g.generated.n)}, reveal ${pct(g.generated.reveal, g.generated.n)}`)
  lines.push(`  page point round trip: ${pct(g.pointsOk, g.points)}`)
  return { text: lines.join('\n'), all }
}
