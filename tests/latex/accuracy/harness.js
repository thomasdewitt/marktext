// The sync accuracy harness: compile real documents, click on words of their
// PDFs, and check where sync lands, in both directions.
//
// A click is made the way the pane makes one: at the x of a character
// boundary of a word (pageText.js reads them from the PDF's glyphs), then
// SyncTeX's line (synctex.js) and the click context go to `refineInSource`.
// The other direction starts at a source position, asks SyncTeX for the
// line's boxes and runs `locateOnPage`.
//
// What a word's right answer is comes from an oracle that does not use
// SyncTeX or the matcher: the PDF's words and the source's words (folded
// alike) are lined up where runs of four words occur once in each, and the
// runs extended word by word. Words the oracle places are graded exactly
// (the word, the character boundary). Words it cannot place are classified
// by what the source holds between their placed neighbours (a citation, an
// equation number, math, ...) and graded against that construct's right
// answer. Words drawn inside an included figure are graded against its
// \includegraphics. The rest (line numbers, page numbers, running heads)
// are counted and not graded.

import fs from 'fs/promises'
import path from 'path'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { contextOf, mediaHeight, pageGlyphs, pageWords, wordAt } from '../../../src/renderer/src/components/pdfPreview/pageText'
import { contextAtSource, foldedSource, foldLatex, foldPlain, indexOf, locateOnPage, PLACEHOLDER, positionOf, refineInSource } from '../../../src/common/latex/syncMatch'
import { bblKeyAt, bibEntryLine, lookupLine, lookupPoint, pdfToSource, readSynctex } from '../../../src/main/latex/synctex'
import { SHOWN_DIR } from '../../../src/main/latex/shown'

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

/** Every page's words, read as the pane reads them. */
export const readPdfWords = async (pdfPath) => {
  const data = new Uint8Array(await fs.readFile(pdfPath))
  // The options the pane opens a PDF with (pdfDocument.js).
  const task = getDocument({ data, verbosity: 0, isEvalSupported: false })
  const doc = await task.promise
  const pages = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const ops = await page.getOperatorList()
    const glyphs = pageGlyphs(ops, OPS, (name) => page.commonObjs.get(name))
    const words = pageWords(glyphs, mediaHeight(page.view))
    for (const word of words) word.page = n
    pages[n] = words
    page.cleanup()
  }
  await task.destroy()
  return pages
}

// The source's words: [{ w, file, at }] with `at` the folded index of the word's first character.
const sourceTokens = (files) => {
  const tokens = []
  for (const [file, { fold }] of files) {
    const re = /[^ ]+/g
    let m
    while ((m = re.exec(fold.folded))) {
      tokens.push({ w: m[0], file, at: m.index })
    }
  }
  return tokens
}

// The PDF's words, folded: [{ w, page, word, chars }] with `chars[k]` the index in
// the PDF word's text of the folded character k.
// Words in the page margins: the line numbers of a journal's discussion
// format, left or right of the text block.
const marginWords = (words) => {
  const text = words.filter((w) => /[a-z]{3}/i.test(w.text) && !w.inForm)
  if (!text.length) return new Set()
  const left = Math.min(...text.map((w) => w.x))
  const right = Math.max(...text.map((w) => w.x + w.width))
  const margin = new Set()
  words.forEach((w, i) => {
    if (/^\d+$/.test(w.text) && (w.x + w.width < left - 1 || w.x > right + 1)) margin.add(i)
  })
  return margin
}

const pdfTokens = (pages) => {
  const tokens = []
  pages.forEach((words, page) => {
    if (!words) return
    const margin = marginWords(words)
    words.forEach((word, index) => {
      if (margin.has(index)) {
        word.margin = true
        return
      }
      const { folded, origin } = foldPlain(word.text)
      const re = /[^ ]+/g
      let m
      while ((m = re.exec(folded))) {
        tokens.push({ w: m[0], page, word: index, chars: origin.slice(m.index, m.index + m[0].length), last: m.index + m[0].length === folded.length })
      }
    })
  })
  return tokens
}

const ANCHOR = 4

/**
 * Place PDF tokens in the source.
 * @returns {Map<number, {token: number, offset: number}[]>} PDF token index →
 *   the source token and the offset in it of the PDF token's first character
 *   (a word hyphenated at a line end is two PDF tokens in one source token).
 */
const placeTokens = (pdf, src, pages) => {
  const gram = (list, i) => list.slice(i, i + ANCHOR).map((t) => t.w).join(' ')
  const count = (list) => {
    const counts = new Map()
    for (let i = 0; i + ANCHOR <= list.length; i++) {
      const g = gram(list, i)
      const c = counts.get(g)
      counts.set(g, c === undefined ? i : -1) // -1: more than once
    }
    return counts
  }
  const srcGrams = count(src)
  const pdfGrams = count(pdf)
  const placed = new Map()
  const conflicts = new Set()
  const set = (p, s, offset = 0) => {
    const old = placed.get(p)
    if (old && (old.token !== s || old.offset !== offset)) conflicts.add(p)
    placed.set(p, { token: s, offset })
  }
  const anchors = []
  for (const [g, p] of pdfGrams) {
    if (p < 0) continue
    const s = srcGrams.get(g)
    if (s === undefined || s < 0) continue
    for (let k = 0; k < ANCHOR; k++) set(p + k, s + k)
    anchors.push([p, s])
  }
  const endsInHyphen = (t) => {
    const word = pages[t.page][t.word]
    return t.last && /[-‐‑]$/.test(word.text)
  }
  // Extend every anchor's run both ways, word by word.
  for (const [p0, s0] of anchors) {
    let p = p0 + ANCHOR - 1
    let s = s0 + ANCHOR - 1
    for (;;) {
      const a = pdf[p + 1]
      const b = src[s + 1]
      if (!a || !b) break
      if (a.w === b.w && a.page === pdf[p].page) {
        set(++p, ++s)
        continue
      }
      // A word hyphenated at the end of a line: two PDF tokens, one source token.
      const c = pdf[p + 2]
      if (c && endsInHyphen(a) && a.w + c.w === b.w) {
        set(p + 1, s + 1, 0)
        set(p + 2, s + 1, a.w.length)
        p += 2
        s++
        continue
      }
      break
    }
    p = p0
    s = s0
    for (;;) {
      const a = pdf[p - 1]
      const b = src[s - 1]
      if (!a || !b) break
      if (a.w === b.w && a.page === pdf[p].page) {
        set(--p, --s)
        continue
      }
      const z = pdf[p - 2]
      if (z && endsInHyphen(z) && z.w + a.w === b.w) {
        set(p - 2, s - 1, 0)
        set(p - 1, s - 1, z.w.length)
        p -= 2
        s--
        continue
      }
      break
    }
  }
  for (const p of conflicts) placed.delete(p)

  // Between two placed words, the words of each side that are left are lined
  // up by their longest common subsequence (words beside a citation or math).
  for (let p = 0; p < pdf.length; p++) {
    if (!placed.has(p) || placed.has(p + 1)) continue
    let q = p + 1
    while (q < pdf.length && !placed.has(q) && q - p < 40) q++
    if (!placed.has(q) || pdf[q].page !== pdf[p].page) continue
    const a = placed.get(p).token
    const b = placed.get(q).token
    if (b <= a + 1 || b - a > 60 || src[a].file !== src[b].file) continue
    const xs = pdf.slice(p + 1, q)
    const ys = src.slice(a + 1, b)
    const table = Array.from({ length: xs.length + 1 }, () => new Array(ys.length + 1).fill(0))
    for (let i = xs.length - 1; i >= 0; i--) {
      for (let j = ys.length - 1; j >= 0; j--) {
        table[i][j] = xs[i].w === ys[j].w ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
      }
    }
    for (let i = 0, j = 0; i < xs.length && j < ys.length;) {
      if (xs[i].w === ys[j].w) {
        if (!placed.has(p + 1 + i)) placed.set(p + 1 + i, { token: a + 1 + j, offset: 0 })
        i++
        j++
      } else if (table[i + 1][j] >= table[i][j + 1]) i++
      else j++
    }
    p = q - 1
  }
  return placed
}

// Which source construct a source index is in, for the category of a placed word.
const categoryAt = (fold, index, file) => {
  if (/\.bbl$/.test(file)) return 'bibliography'
  let category = 'body'
  const rank = { footnote: 4, caption: 3, heading: 2, math: 1, display: 1 }
  let best = 0
  for (const span of fold.spans) {
    if (span.start <= index && index < span.end && (rank[span.kind] || 0) > best) {
      best = rank[span.kind]
      category = span.kind === 'display' ? 'math' : span.kind
    }
  }
  return category
}

const GAP_KINDS = { cite: 'citation', eqnum: 'equation number', ref: 'reference', footnote: 'footnote mark', section: 'heading number', caption: 'caption label', item: 'list label', generated: 'generated' }

/**
 * Grade sync on one compiled document.
 *
 * @param {object} options
 * @param {string} options.pdf The PDF in the build folder.
 * @param {string} options.root The folder the document was compiled from.
 * @param {number} [options.samples] Clicks per category at most.
 * @param {number} [options.seed]
 */
export const gradeDocument = async ({ pdf, root, samples = 400, seed = 1, reach = 6 }) => {
  const rand = random(seed)
  const pages = await readPdfWords(pdf)
  const bibTexts = new Map()
  const bibText = async (file) => {
    if (!bibTexts.has(file)) bibTexts.set(file, await fs.readFile(file, 'utf8'))
    return bibTexts.get(file)
  }
  const synctex = await readSynctex(pdf)

  // The sources: every input SyncTeX names that lives in the document's folder or the build folder.
  const files = new Map()
  // The PDF on show is in the build folder's `shown` folder (shown.js).
  const buildDir = path.basename(path.dirname(pdf)) === SHOWN_DIR ? path.dirname(path.dirname(pdf)) : path.dirname(pdf)
  for (const file of synctex.files.values()) {
    if (files.has(file) || !/\.(tex|bbl)$/.test(file)) continue
    if (!file.startsWith(root + path.sep) && !file.startsWith(buildDir + path.sep)) continue
    const text = await fs.readFile(file, 'utf8')
    files.set(file, { text, fold: foldLatex(text) })
  }

  const src = sourceTokens(files)
  const pdfT = pdfTokens(pages)
  const placed = placeTokens(pdfT, src, pages)

  // Every PDF word's category and right answer.
  const byWord = new Map() // `${page}:${word}` → { category, truth }
  const key = (page, word) => `${page}:${word}`
  pages.forEach((words, page) => words && words.forEach((w, i) => w.margin && byWord.set(key(page, i), { category: 'margin' })))
  pdfT.forEach((t, p) => {
    const k = key(t.page, t.word)
    const place = placed.get(p)
    const word = pages[t.page][t.word]
    if (word.inForm) {
      byWord.set(k, { category: 'figure text' })
      return
    }
    if (place) {
      const s = src[place.token]
      const { fold, text } = files.get(s.file)
      // Where each folded character of this PDF token is in the source.
      const chars = t.chars.map((rawIndex, c) => ({ rawIndex, at: s.at + place.offset + c }))
      const old = byWord.get(k)
      const entry = old && old.placed ? old : { placed: true, file: s.file, chars: [], category: categoryAt(fold, fold.origin[s.at], s.file) }
      for (const { rawIndex, at } of chars) {
        entry.chars.push({ rawIndex, start: fold.origin[at], end: fold.originEnd[at] })
      }
      entry.text = text
      byWord.set(k, entry)
    }
  })
  // Words not placed: what lies in the source between their placed neighbours.
  pdfT.forEach((t, p) => {
    const k = key(t.page, t.word)
    if (byWord.has(k)) return
    let before = null
    let after = null
    for (let q = p - 1; q >= 0 && pdfT[q].page === t.page && p - q <= 12; q--) {
      if (placed.has(q)) {
        before = src[placed.get(q).token]
        break
      }
    }
    for (let q = p + 1; q < pdfT.length && pdfT[q].page === t.page && q - p <= 12; q++) {
      if (placed.has(q)) {
        after = src[placed.get(q).token]
        break
      }
    }
    if (!before || !after || before.file !== after.file || after.at <= before.at || after.at - before.at > 400) {
      byWord.set(k, { category: 'unplaced' })
      return
    }
    const { fold } = files.get(before.file)
    const kinds = []
    for (let a = before.at; a < after.at; a++) {
      if (fold.folded[a] === PLACEHOLDER) kinds.push(fold.placeholders.get(a))
    }
    const from = fold.origin[before.at]
    const to = fold.origin[after.at]
    const maths = fold.spans.filter((s) => (s.kind === 'math' || s.kind === 'display') && s.start < to && s.end > from)
    const word = pages[t.page][t.word]
    const eqnum = kinds.find((c) => c.kind === 'eqnum')
    if (eqnum && /^\([A-Z]?\d+(\.\d+)?[a-z]?\)[.,;]?$/.test(word.text)) {
      byWord.set(k, { category: 'equation number', construct: eqnum, file: before.file })
    } else if (kinds.length === 1 && kinds[0].kind !== 'eqnum' && !maths.length) {
      byWord.set(k, { category: GAP_KINDS[kinds[0].kind] || kinds[0].kind, construct: kinds[0], file: before.file })
    } else if (maths.length && kinds.every((c) => c.kind === 'eqnum')) {
      byWord.set(k, { category: 'math symbol', construct: { kind: 'math', spans: maths, start: maths[0].start, end: maths[maths.length - 1].end }, file: before.file })
    } else {
      byWord.set(k, { category: 'unplaced' })
    }
  })

  // Sample words per category.
  const byCategory = new Map()
  for (const [k, entry] of byWord) {
    if (!byCategory.has(entry.category)) byCategory.set(entry.category, [])
    byCategory.get(entry.category).push(k)
  }
  const results = new Map()
  const note = (category, field, ok) => {
    if (!results.has(category)) results.set(category, { total: 0, available: byCategory.get(category).length, misses: [] })
    const r = results.get(category)
    r[field] = (r[field] || 0) + (ok ? 1 : 0)
  }

  let clickTime = 0
  let clicks = 0
  // Reference-list clicks followed on to the .bib (pdfToSource), graded by
  // the entry's key and by the letters on each side of the caret there.
  const bib = { total: 0, entry: 0, word: 0, char: 0, misses: [] }
  for (const [category, keys] of byCategory) {
    // A fixed shuffle, then the first `samples`.
    const order = keys.map((k) => [rand(), k]).sort((a, b) => a[0] - b[0]).map(([, k]) => k)
    for (const k of order.slice(0, samples)) {
      const [page, w] = k.split(':').map(Number)
      const words = pages[page]
      const word = words[w]
      const entry = byWord.get(k)
      const r = (results.get(category) || (note(category, 'total', false), results.get(category)))
      r.total++

      // A character boundary inside the word's letters, and a click next to it.
      const { origin, folded } = foldPlain(word.text)
      const letters = origin.filter((o, i) => folded[i] !== ' ')
      const lo = letters.length ? letters[0] : 0
      const hi = letters.length ? letters[letters.length - 1] + 1 : word.text.length
      const offset = lo + Math.floor(rand() * (hi - lo + 1))
      const left = word.edges[Math.max(0, offset - 1)]
      const right = word.edges[Math.min(word.edges.length - 1, offset + 1)]
      const edge = word.edges[offset]
      const jitter = (rand() - 0.5) * 0.6 * Math.min(edge - left || Infinity, right - edge || Infinity, 3)
      const x = edge + (Number.isFinite(jitter) ? jitter : 0)
      const y = word.baseline - 0.3 * word.height

      // The pane: which word and boundary the click is on.
      const t0 = performance.now()
      const hit = wordAt(words, x, y)
      const paneOk = hit && hit.index === w && hit.offset === offset
      note(category, 'pdfSide', paneOk)
      if (!hit) continue
      const context = contextOf(words, hit.index, hit.offset, reach)
      if (words[hit.index].inForm) context.figure = true

      // SyncTeX, then the matcher.
      const found = lookupPoint(synctex.pages[page], x, y)
      const file = found && synctex.files.get(found.tag)
      const source = file && files.get(file)
      let answer = null
      if (source) answer = refineInSource(source.text, found.line, context)
      clickTime += performance.now() - t0
      clicks++

      const miss = (why) => {
        if (r.misses.length < 12) r.misses.push({ why, word: word.text, offset, context: [...context.before, `[${context.word}]`, ...context.after].join(' '), got: answer && file ? `${path.basename(file)}:${answer.line}:${answer.column} ${answer.kind}` : 'none', synctexLine: found && found.line })
      }

      if (!answer) {
        note(category, 'word', false)
        miss('no answer')
        continue
      }
      const index = source.text.split('\n').slice(0, answer.line - 1).reduce((n, l) => n + l.length + 1, 0) + answer.column

      if (category === 'bibliography' && entry.placed) {
        bib.total++
        const key = bblKeyAt(source.text, found.line)
        const to = await pdfToSource(pdf, { page, x, y })
        const text = to && /\.bib$/.test(to.file) ? await bibText(to.file) : null
        const entryOk = Boolean(text && key && bibEntryLine(text, key) === to.line)
        bib.entry += entryOk ? 1 : 0
        if (entryOk) {
          // The caret in the folded .bib: before folded character `c`.
          const at = refineInSource(text, to.line, context)
          const fold = foldedSource(text)
          const i = indexOf(text, at)
          let c = fold.folded.length
          for (let f = 0; f < fold.folded.length; f++) {
            if (fold.origin[f] >= i && fold.folded[f] !== ' ') {
              c = f
              break
            }
          }
          // A caret at a word's end (before the punctuation or space after it) is after that word's last character.
          let p = c - 1
          while (p >= 0 && fold.folded[p] === ' ') p--
          if (p >= 0 && fold.originEnd[p] <= i && (c === fold.folded.length || fold.origin[c] > i)) c = p + 1
          // The clicked text around the caret: the run of letters it is in,
          // split at the caret. The .bib may spell out what the reference
          // list abbreviates ("J." for "Jason"), so the part after the caret
          // only has to begin the .bib's word.
          const clicked = foldPlain(word.text)
          let k = clicked.origin.findIndex((o, n) => o >= offset && clicked.folded[n] !== ' ')
          if (k === -1) k = clicked.folded.length
          const W = clicked.folded
          const segStart = W.lastIndexOf(' ', k - 1) + 1
          const segEnd = W.indexOf(' ', k) === -1 ? W.length : W.indexOf(' ', k)
          const before = W.slice(segStart, k)
          const after = W.slice(k, segEnd)
          // Spaces at the caret do not count: "A|.S." and "A.|S." are one boundary.
          const left = fold.folded.slice(0, c).replace(/ +$/, '')
          const right = fold.folded.slice(c).replace(/^ +/, '')
          const caretOk = at.exact && left.endsWith(before) && right.startsWith(after)
          let a = c
          while (a > 0 && fold.folded[a - 1] !== ' ') a--
          const bibWord = fold.folded.slice(a, fold.folded.indexOf(' ', a) === -1 ? undefined : fold.folded.indexOf(' ', a))
          const segment = W.slice(segStart, segEnd)
          const wordOk = at.exact && (bibWord.startsWith(segment) || caretOk)
          bib.word += wordOk ? 1 : 0
          bib.char += caretOk ? 1 : 0
          if (!caretOk && bib.misses.length < 12) bib.misses.push(`${word.text}@${offset} → ${path.basename(to.file)}:${at.line}:${at.column} (${at.kind}) ${JSON.stringify(text.slice(Math.max(0, i - 25), i) + '|' + text.slice(i, i + 25))} | ${[...context.before.slice(-4), `[${context.word}]`, ...context.after.slice(0, 4)].join(' ')}`)
        } else if (bib.misses.length < 12) {
          bib.misses.push(`${word.text}: key ${key}, got ${to ? `${path.basename(to.file)}:${to.line}` : 'none'}`)
        }
      }

      if (entry.placed) {
        // The exact character: the boundary before the folded character at `offset`, or after the last.
        const before = entry.chars.find((c) => c.rawIndex >= offset)
        const lastChar = entry.chars[entry.chars.length - 1]
        const truth = before ? before.start : lastChar.end
        // Every place between the same two letters is the same boundary: a
        // click on "f|(r)" may land before the "(" or after it.
        const prevChar = entry.chars.filter((c) => c.rawIndex < offset).pop()
        const lo = prevChar && prevChar.end <= truth && !/[\p{L}\p{N}]/u.test(entry.text.slice(prevChar.end, truth).replace(/\\[a-zA-Z]+/g, '')) ? prevChar.end : truth
        // And up to the next letter: "1005|.7" or "1005.|7".
        const hi = truth + /^[^\p{L}\p{N}\\]*/u.exec(entry.text.slice(truth, truth + 40))[0].length
        const wordStart = entry.chars[0].start
        const wordEnd = Math.max(lastChar.end, hi)
        const sameFile = file === entry.file
        const inWord = sameFile && index >= wordStart && index <= wordEnd
        note(category, 'word', inWord)
        note(category, 'char', sameFile && index >= lo && index <= hi)
        if (!inWord) miss(`wanted ${path.basename(entry.file)}:${positionOf(entry.text, truth).line}:${positionOf(entry.text, truth).column}`)
        else if (index !== truth) miss(`char off by ${index - truth}`)
      } else if (entry.construct) {
        const c = entry.construct
        const sameFile = file === entry.file
        let ok
        if (category === 'citation') ok = sameFile && index >= c.start && index <= c.end
        else if (category === 'math symbol') ok = sameFile && c.spans.some((m) => index >= m.start && index <= m.end)
        else if (category === 'reference') ok = sameFile && index >= c.start && index <= c.end
        else ok = sameFile && index === c.target
        note(category, 'word', ok)
        if (category === 'citation') {
          const keyHit = c.keys.find((kk) => kk.start === index)
          note(category, 'char', Boolean(keyHit))
        }
        if (!ok) miss(`wanted ${c.kind} at ${positionOf(files.get(entry.file).text, c.target ?? c.start).line}:${positionOf(files.get(entry.file).text, c.target ?? c.start).column}`)
      } else if (category === 'figure text') {
        const ok = answer.kind === 'figure'
        note(category, 'word', ok)
        if (!ok) miss('wanted the \\includegraphics')
      } else {
        note(category, 'word', null)
        if (r.misses.length < 12) miss('ungraded')
      }
    }
  }

  // The other direction: from the source position of placed words to the page.
  const forward = { total: 0, word: 0, char: 0, misses: [], time: 0 }
  const placedKeys = (byCategory.get('body') || []).slice()
  const order = placedKeys.map((k) => [rand(), k]).sort((a, b) => a[0] - b[0]).map(([, k]) => k)
  for (const k of order.slice(0, samples)) {
    const [page, w] = k.split(':').map(Number)
    const entry = byWord.get(k)
    const words = pages[page]
    const offset = Math.floor(rand() * (entry.chars.length + 1))
    const sourceIndex = offset < entry.chars.length ? entry.chars[offset].start : entry.chars[entry.chars.length - 1].end
    const rawOffset = offset < entry.chars.length ? entry.chars[offset].rawIndex : entry.chars[entry.chars.length - 1].rawIndex + 1
    const position = positionOf(entry.text, sourceIndex)
    const t0 = performance.now()
    let tag = null
    for (const [t, f] of synctex.files) if (f === entry.file) tag = t
    const boxes = lookupLine(synctex.pages, tag, position.line)
    const context = contextAtSource(entry.text, position)
    const pagesNear = [...new Set(boxes.map((b) => b.page))]
    const candidates = pagesNear.flatMap((p) => pages[p] || [])
    const box = locateOnPage(candidates, context, boxes)
    forward.time += performance.now() - t0
    forward.total++
    const target = words[w]
    // Every caret between the same two letters is the same place: before or
    // after the punctuation between them ("gap|-abort", "gap-|abort"), and,
    // for a word hyphenated at a line end, the start of its second part.
    const lo = offset > 0 ? entry.chars[offset - 1].rawIndex + 1 : rawOffset
    const carets = []
    for (let r = lo; r <= rawOffset; r++) carets.push({ word: target, x: target.edges[r] })
    const nextWord = words[w + 1]
    if (offset === entry.chars.length && /-$/.test(target.text) && nextWord) carets.push({ word: nextWord, x: nextWord.edges[0] })
    const got = box && candidates[box.index]
    const wordOk = Boolean(got && carets.some((c) => c.word === got))
    forward.word += wordOk ? 1 : 0
    const charOk = wordOk && carets.some((c) => c.word === got && Math.abs(box.caret - c.x) < 0.01)
    forward.char += charOk ? 1 : 0
    if (!charOk && forward.misses.length < 12) {
      forward.misses.push({ word: target.text, rawOffset, got: box ? `${candidates[box.index].text}@${box.caret.toFixed(1)} (want ${target.edges[rawOffset].toFixed(1)})` : 'none', context: context && [...context.before, `[${context.word}|${context.offset}]`, ...context.after].join(' '), boxes: boxes.length })
    }
  }

  return { results, forward, bib, clickMs: clickTime / Math.max(1, clicks), forwardMs: forward.time / Math.max(1, forward.total), placedWords: [...byWord.values()].filter((e) => e.placed).length, pdfWords: pdfT.length }
}

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-')

/** A table of a `gradeDocument` result, as text. */
export const report = (name, graded, { misses = false } = {}) => {
  const lines = [`${name}: ${graded.pdfWords} PDF words, ${graded.placedWords} placed by the oracle; click ${graded.clickMs.toFixed(1)} ms, reveal ${graded.forwardMs.toFixed(1)} ms on average`]
  lines.push('  PDF → source      clicks  pdf-side  right place  exact char')
  const order = ['body', 'heading', 'caption', 'footnote', 'math', 'bibliography', 'citation', 'reference', 'equation number', 'footnote mark', 'heading number', 'caption label', 'list label', 'math symbol', 'figure text', 'generated', 'unplaced']
  const rows = [...graded.results.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
  for (const [category, r] of rows) {
    const graded = category !== 'unplaced' && category !== 'margin'
    lines.push(`  ${category.padEnd(18)}${String(r.total).padStart(6)}  ${pct(r.pdfSide || 0, r.total).padStart(8)}  ${graded ? pct(r.word || 0, r.total).padStart(11) : '          -'}  ${r.char !== undefined ? pct(r.char, r.total).padStart(10) : '         -'}`)
  }
  const f = graded.forward
  lines.push(`  source → PDF (body) ${f.total} reveals: right word ${pct(f.word, f.total)}, exact boundary ${pct(f.char, f.total)}`)
  const b = graded.bib
  if (b && b.total) lines.push(`  reference list → .bib ${b.total} clicks: right entry ${pct(b.entry, b.total)}, right word ${pct(b.word, b.total)}, exact character ${pct(b.char, b.total)}`)
  if (misses) {
    for (const [category, r] of rows) {
      if (!r.misses.length) continue
      lines.push(`  misses, ${category}:`)
      for (const m of r.misses) lines.push(`    ${m.why} | got ${m.got} (synctex ${m.synctexLine}) | ${m.word}@${m.offset} | ${m.context}`)
    }
    if (b && b.misses.length) {
      lines.push('  misses, reference list → .bib:')
      for (const m of b.misses) lines.push(`    ${m}`)
    }
    if (f.misses.length) {
      lines.push('  misses, source → PDF:')
      for (const m of f.misses) lines.push(`    ${m.word}@${m.rawOffset} got ${m.got} | boxes ${m.boxes} | ${m.context}`)
    }
  }
  return lines.join('\n')
}
