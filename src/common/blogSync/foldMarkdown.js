// Markdown source folded to what its blog page shows, for sync between the
// page and the note (see match.js).
//
// The fold is the one LaTeX sync uses (src/common/latex/syncMatch.js):
// lowercase letters and digits without accents, every run of anything else
// one space. Markdown's markup is punctuation, so most of it folds away by
// itself: `**bold**` and the page's "bold" both read "bold". What is left to
// do here is what would otherwise fold to letters the page does not show, or
// leave out letters it does:
//
// - shown as written: code (spans, fences, indented), whose `<div>` or `$` is
//   text; an autolink's URL.
// - not shown: front matter (but for the title), a fence's language, a link's
//   destination and title, a reference link's label, a link definition, HTML
//   tags and comments, an ordered list's numbers, a task box, a footnote
//   definition's label.
// - shown as something else: math, which is folded as TeX is (KaTeX draws
//   `\alpha` as α, and the page's glyphs fold to the same letters); an entity,
//   as the character it stands for.
// - generated: a footnote reference (the page shows a number), an image, an
//   equation number. Each is a PLACEHOLDER, which a click on the page's
//   number or picture lands on.
//
// Imported by the editor and by the blog preview's preload, so it imports
// nothing outside src/common.

import { foldChar, foldLatex, PLACEHOLDER } from '../latex/syncMatch'
import { INLINE_MATH } from '../marked/inlineMath'

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  times: '×',
  deg: '°',
  plusmn: '±',
  micro: 'µ',
  middot: '·',
  copy: '©',
  reg: '®',
  shy: '­',
  thinsp: ' ',
  ensp: ' ',
  emsp: ' '
}

// A named entity this table does not know is read as punctuation; most are.
const decodeEntity = (body) => {
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  }
  if (ENTITIES[body] !== undefined) return ENTITIES[body]
  // Accented letters: &eacute; &uuml; &ntilde; …
  const accent = /^([a-zA-Z])(acute|grave|circ|uml|tilde|ring|cedil|slash)$/.exec(body)
  return accent ? accent[1] : ''
}

const FRONT_MATTER = /^(---|\+\+\+|;;;)[ \t]*\n([\s\S]*?\n)?\1[ \t]*(?:\n|$)/
const FENCE = /^(`{3,}|~{3,})(.*)$/
const LINK_DEFINITION = /^\[(?!\^)(?:\\.|[^\]\\])+\]:[ \t]*\S+(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/
const FOOTNOTE_LABEL = /^\[\^[^\]\s]+\]:/
const BLOCKQUOTE = /^ {0,3}> ?/
const LIST_ITEM = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])(?:[ \t]+|$)/
const TASK = /^\[[ xX]\](?=[ \t])/

// Inline constructs, tried at the character that starts them.
const INLINE_DISPLAY_MATH = /^\$\$([^$]*?[^$\\])\$\$(?!\$)/
const IMAGE = /^!\[(?:\\.|[^\]\\])*\](?:\((?:[^()\s]|\([^)]*\))*(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|\[[^\]]*\])/
const FOOTNOTE_REF = /^\[\^([^^[\]\s]+?)\]/
const DESTINATION = /^\(\s*(?:<[^>]*>|(?:[^()\s]|\([^)]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/
const LABEL = /^\[(?:\\.|[^\]\\])*\]/
const AUTOLINK = /^<(?:[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^<>\s]*|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/
const COMMENT = /^<!--[\s\S]*?-->/
const IMG_TAG = /^<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/i
const RAW_TAG = /^<(script|style)\b[\s\S]*?<\/\1\s*>/i
const TAG = /^<\/?[a-zA-Z][\w-]*(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/
const ENTITY = /^&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/
const ESCAPABLE = /[!-/:-@[-`{-~]/

const isBlank = (line) => /^[ \t]*$/.test(line)
const normalLabel = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase()

// The argument of a TeX command at `i` (after spaces): [start, end) of a
// braced group, a control sequence or one character.
const texArgument = (tex, i) => {
  while (i < tex.length && /\s/.test(tex[i])) i++
  if (tex[i] === '{') {
    let depth = 0
    for (let k = i; k < tex.length; k++) {
      if (tex[k] === '\\') k++
      else if (tex[k] === '{') depth++
      else if (tex[k] === '}' && --depth === 0) return [i, k + 1]
    }
    return [i, tex.length]
  }
  if (tex[i] === '\\') {
    let k = i + 1
    if (/[a-zA-Z]/.test(tex[k] || '')) while (k < tex.length && /[a-zA-Z]/.test(tex[k])) k++
    else k++
    return [i, k]
  }
  return [i, Math.min(i + 1, tex.length)]
}

/**
 * Folded math, put in the order KaTeX writes it in the page.
 *
 * KaTeX stacks things bottom to top in its HTML: a fraction's denominator
 * comes before its numerator (`\frac{1}{2}` reads "21"), a subscript before
 * a superscript (`x^2_i` reads "xi2"). The folded characters of each such
 * pair are swapped, keeping where they came from; inner pairs first.
 *
 * @param {Array<{c: string, o: number}>} items The folded math, in source order.
 * @param {string} tex The math's source, which starts at `offset` in the note.
 */
export const katexOrder = (items, tex, offset) => {
  const swaps = []
  const stacked = /\\(?:[dtc]?frac|[dt]?binom)(?![a-zA-Z])/g
  let m
  while ((m = stacked.exec(tex))) {
    const top = texArgument(tex, m.index + m[0].length)
    const bottom = texArgument(tex, top[1])
    if (top[1] > top[0] && bottom[1] > bottom[0]) swaps.push([top, bottom])
  }
  for (let i = tex.indexOf('^'); i !== -1; i = tex.indexOf('^', i + 1)) {
    if (tex[i - 1] === '\\') continue
    const sup = texArgument(tex, i + 1)
    let k = sup[1]
    while (k < tex.length && /\s/.test(tex[k])) k++
    if (tex[k] === '_') swaps.push([sup, texArgument(tex, k + 1)])
  }
  if (!swaps.length) return items
  swaps.sort((a, b) => a[1][1] - a[0][0] - (b[1][1] - b[0][0]))
  let order = items
  for (const [[a0, a1], [b0, b1]] of swaps) {
    const inA = (x) => x.o >= offset + a0 && x.o < offset + a1
    const inB = (x) => x.o >= offset + b0 && x.o < offset + b1
    const first = order.findIndex((x) => inA(x) || inB(x))
    if (first === -1) continue
    let last = order.length - 1
    while (!inA(order[last]) && !inB(order[last])) last--
    const span = order.slice(first, last + 1)
    const top = span.filter(inA)
    const bottom = span.filter(inB)
    if (!top.length || !bottom.length) continue
    const others = span.filter((x) => !inA(x) && !inB(x) && x.c !== ' ')
    order = [...order.slice(0, first), ...others, ...bottom, ...top, ...order.slice(last + 1)]
  }
  return order
}

/**
 * Fold markdown to what its page shows.
 *
 * @param {string} text A note's markdown (the live buffer).
 * @returns {{
 *   folded: string,          letters, digits, ' ' and PLACEHOLDER
 *   origin: number[],        index in `text` each folded character came from
 *   originEnd: number[],     index after the source characters it came from
 *   placeholders: Map<number, object>,   folded index → { kind: 'footnote'|'image'|'eqnum', start, end, target }
 *   spans: object[]          { kind: 'math'|'display'|'code', start, end }
 * }}
 */
export const foldMarkdown = (text) => {
  // What the page does not show, character by character.
  const hidden = new Uint8Array(text.length)
  const hide = (start, end) => hidden.fill(1, start, end)
  // Constructs folded otherwise than letter by letter, by start: math, a
  // placeholder, an entity.
  const special = new Map()
  const spans = []
  // Ranges whose characters are shown as written.
  const verbatim = new Uint8Array(text.length)

  // --- Blocks, line by line ---------------------------------------------------

  let i = 0
  const front = FRONT_MATTER.exec(text)
  if (front) {
    hide(0, front[0].length)
    // The title shows, at the top of the page.
    const body = front[2] || ''
    const title = /^title:[ \t]*(.*)$/m.exec(body)
    if (title) {
      const start = front[0].indexOf('\n') + 1 + title.index + title[0].length - title[1].length
      hidden.fill(0, start, start + title[1].length)
    }
    i = front[0].length
  }

  const lines = []
  for (let start = i; start <= text.length;) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    lines.push({ start, end })
    if (end === text.length) break
    start = end + 1
  }

  // The container markers at the start of a line (blockquote `>`, a list
  // item's bullet or number, a task box): where its content starts, whether
  // it opens a list item, and what of the markers the page does not show.
  const content = (start, end) => {
    let k = start
    let item = false
    const unshown = []
    for (;;) {
      const rest = text.slice(k, end)
      const quote = BLOCKQUOTE.exec(rest)
      if (quote) {
        k += quote[0].length
        continue
      }
      const list = LIST_ITEM.exec(rest)
      if (list) {
        // An ordered list's number is the list's counter, not text.
        if (list[1]) unshown.push([k, k + list[0].length])
        k += list[0].length
        item = true
        const task = TASK.exec(text.slice(k, end))
        if (task) {
          unshown.push([k, k + task[0].length])
          k += task[0].length
        }
        continue
      }
      return { at: k, item, unshown }
    }
  }
  // The text of a line after its container markers.
  const inner = ({ start, end }) => text.slice(content(start, end).at, end)

  // Lines of inline text, grouped into runs within which inline constructs
  // (code spans, math) may continue from line to line.
  const runs = []
  let run = null
  const endRun = () => {
    if (run) runs.push(run)
    run = null
  }
  let inList = false
  let previousBlank = true
  // The labels link definitions give: `[text][label]` hides its label only
  // when it is one of them (otherwise the page shows it as written).
  const defined = new Set()
  for (let n = 0; n < lines.length; n++) {
    const { start, end } = lines[n]
    const line = text.slice(start, end)
    if (isBlank(line)) {
      endRun()
      previousBlank = true
      continue
    }
    const { at, item, unshown } = content(start, end)
    for (const [a, b] of unshown) hide(a, b)
    const rest = text.slice(at, end)
    if (item) inList = true
    else if (at === start && !/^[ \t]/.test(line)) inList = false

    // A fence: its language is not shown, its code is shown as written.
    const fence = FENCE.exec(rest)
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      endRun()
      const mark = fence[1]
      const isMath = fence[2].trim() === 'math' && mark[0] === '`'
      hide(start, end)
      const closing = new RegExp(`^ {0,3}\\${mark[0]}{${mark.length},}[ \\t]*$`)
      let close = n + 1
      while (close < lines.length && !closing.test(inner(lines[close]))) close++
      const bodyStart = n + 1 < lines.length ? lines[n + 1].start : end
      const bodyEnd = close < lines.length ? lines[close].start : text.length
      if (isMath && bodyEnd > bodyStart) {
        // Up to the line end before the closing fence.
        special.set(bodyStart, { kind: 'math', display: true, end: close < lines.length ? bodyEnd - 1 : bodyEnd })
      } else if (bodyEnd > bodyStart) {
        verbatim.fill(1, bodyStart, bodyEnd)
        spans.push({ kind: 'code', start: bodyStart, end: bodyEnd })
      }
      if (close < lines.length) hide(lines[close].start, lines[close].end)
      n = close
      previousBlank = false
      continue
    }

    // Display math on lines of its own.
    if (/^\$\$[ \t]*$/.test(rest)) {
      let close = n + 1
      while (close < lines.length && !/^\$\$[ \t]*$/.test(inner(lines[close]).trimStart())) close++
      if (close < lines.length) {
        endRun()
        special.set(at, { kind: 'math', display: true, end: lines[close].end })
        n = close
        previousBlank = false
        continue
      }
    }

    // Indented code: four spaces in, after a blank line, outside a list.
    if (!inList && at === start && /^( {4}|\t)/.test(line) && (previousBlank || (run && run.code))) {
      if (!run || !run.code) {
        endRun()
        run = { start, end, code: true }
      }
      run.end = end
      verbatim.fill(1, start, end)
      previousBlank = false
      continue
    }

    if (LINK_DEFINITION.test(rest.trim())) {
      defined.add(normalLabel(/^\[((?:\\.|[^\]\\])+)\]/.exec(rest.trim())[1]))
      endRun()
      hide(start, end)
      previousBlank = false
      continue
    }
    const label = FOOTNOTE_LABEL.exec(rest)
    if (label) {
      // A footnote's label: the page numbers the list instead. Its further
      // paragraphs are indented like a list item's.
      endRun()
      inList = true
      hide(at, at + label[0].length)
      run = { start: at + label[0].length, end }
      previousBlank = false
      continue
    }
    // An ATX heading starts a run of its own.
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(rest)) endRun()
    if (!run || run.code) {
      endRun()
      run = { start: at, end }
    }
    run.end = end
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(rest)) endRun()
    previousBlank = false
  }
  endRun()

  // --- Inline constructs, run by run ---------------------------------------

  for (const { start, end, code } of runs) {
    if (code) continue
    let brackets = 0
    for (let k = start; k < end;) {
      if (hidden[k] || verbatim[k]) {
        k++
        continue
      }
      const ch = text[k]
      const rest = () => text.slice(k, end)
      if (ch === '\\') {
        // An escaped character shows (as punctuation); the backslash does not.
        k += ESCAPABLE.test(text[k + 1] || '') ? 2 : 1
        continue
      }
      if (ch === '`') {
        let n = k
        while (text[n] === '`') n++
        const ticks = n - k
        let close = text.indexOf('`'.repeat(ticks), n)
        while (close !== -1 && close < end && (text[close + ticks] === '`' || text[close - 1] === '`')) {
          let m = close
          while (text[m] === '`') m++
          close = text.indexOf('`'.repeat(ticks), m)
        }
        if (close !== -1 && close < end) {
          verbatim.fill(1, n, close)
          spans.push({ kind: 'code', start: n, end: close })
          k = close + ticks
        } else {
          k = n
        }
        continue
      }
      if (ch === '$') {
        const display = INLINE_DISPLAY_MATH.exec(rest())
        const math = display || INLINE_MATH.exec(rest())
        if (math) {
          special.set(k, { kind: 'math', display: Boolean(display), end: k + math[0].length })
          k += math[0].length
          continue
        }
        k++
        continue
      }
      if (ch === '!' && text[k + 1] === '[') {
        const image = IMAGE.exec(rest())
        if (image) {
          special.set(k, { kind: 'image', end: k + image[0].length })
          k += image[0].length
          continue
        }
      }
      if (ch === '[') {
        const note = FOOTNOTE_REF.exec(rest())
        if (note) {
          special.set(k, { kind: 'footnote', end: k + note[0].length })
          k += note[0].length
          continue
        }
        if (/^\[TOC\]/.test(rest())) {
          hide(k, k + 5)
          k += 5
          continue
        }
        brackets++
        k++
        continue
      }
      if (ch === ']' && brackets > 0) {
        brackets--
        k++
        // A link's destination, or a reference link's label.
        const after = text.slice(k, end)
        const label = after[0] === '[' && LABEL.exec(after)
        const destination = DESTINATION.exec(after) || (label && (label[0] === '[]' || defined.has(normalLabel(label[0].slice(1, -1)))) && label)
        if (destination) {
          hide(k, k + destination[0].length)
          k += destination[0].length
        }
        continue
      }
      if (ch === '<') {
        const r = rest()
        const autolink = AUTOLINK.exec(r)
        if (autolink) {
          k += autolink[0].length
          continue
        }
        const img = IMG_TAG.exec(r)
        if (img) {
          special.set(k, { kind: 'image', end: k + img[0].length })
          k += img[0].length
          continue
        }
        const skipped = COMMENT.exec(text.slice(k)) || RAW_TAG.exec(text.slice(k)) || TAG.exec(r)
        if (skipped) {
          hide(k, k + skipped[0].length)
          k += skipped[0].length
          continue
        }
      }
      if (ch === '&') {
        const entity = ENTITY.exec(rest())
        if (entity) {
          special.set(k, { kind: 'entity', end: k + entity[0].length, char: decodeEntity(entity[1]) })
          k += entity[0].length
          continue
        }
      }
      k++
    }
  }

  // --- The fold ---------------------------------------------------------------

  const out = []
  let last = ''
  const origin = []
  const originEnd = []
  const placeholders = new Map()
  let gap = false
  const sep = (at) => {
    if (out.length && last !== ' ') {
      out.push(' ')
      last = ' '
      origin.push(at)
      originEnd.push(at)
    }
    gap = false
  }
  const push = (piece, start, end) => {
    out.push(piece)
    last = piece
    origin.push(start)
    originEnd.push(end)
  }
  const emit = (ch, start, end) => {
    const f = foldChar(ch)
    if (!f) {
      gap = true
      return
    }
    if (gap) sep(start)
    for (const piece of f) push(piece, start, end)
  }
  const placeholder = (info) => {
    sep(info.start)
    placeholders.set(out.length, info)
    push(PLACEHOLDER, info.start, info.end)
    gap = true
  }
  // Math as TeX folds it, spliced in, in the order KaTeX writes it (see
  // `katexOrder`). Display math is handed to foldLatex as `\[…\]`, inline
  // math as written (`$…$`).
  const math = (start, end, display) => {
    const source = text.slice(start, end)
    let inner = start
    let innerEnd = end
    if (display && source.startsWith('$$')) {
      inner += 2
      const close = source.trimEnd()
      if (close.length > 2 && close.endsWith('$$')) innerEnd = start + close.length - 2
    }
    const sub = display ? foldLatex(`\\[${text.slice(inner, innerEnd)}\\]`) : foldLatex(source)
    // An index of what foldLatex read, in the note.
    const shift = display ? inner - 2 : start
    const at = (x) => Math.min(end, Math.max(start, shift + x))
    const items = []
    for (let k = 0; k < sub.folded.length; k++) {
      const c = sub.folded[k]
      items.push({ c, o: at(sub.origin[k]), oe: at(sub.originEnd[k]), info: c === PLACEHOLDER ? sub.placeholders.get(k) : null })
    }
    for (const item of katexOrder(items, source, start)) {
      if (item.c === ' ') {
        gap = true
      } else if (item.c === PLACEHOLDER) {
        // A number KaTeX prints (\eqref, \ref): the command that asks for it.
        const { kind, start: s0, end: e0 } = item.info
        placeholder({ kind, start: at(s0), end: at(e0), target: at(s0) })
      } else {
        if (gap) sep(item.o)
        gap = false
        push(item.c, item.o, item.oe)
      }
    }
    // An equation number KaTeX prints for a \label (or a \tag).
    const label = display && /\\(label|tag)\s*\{[^{}]*\}/.exec(source)
    if (label) placeholder({ kind: 'eqnum', start: start + label.index, end: start + label.index + label[0].length, target: start })
    spans.push({ kind: display ? 'display' : 'math', start, end })
    gap = true
  }

  for (let k = 0; k < text.length;) {
    const construct = special.get(k)
    if (construct) {
      const { kind, end } = construct
      if (kind === 'math') {
        math(k, end, construct.display)
      } else if (kind === 'entity') {
        if (construct.char) emit(construct.char, k, end)
        else gap = true
      } else {
        placeholder({ kind, start: k, end, target: k })
      }
      k = end
      continue
    }
    if (hidden[k]) {
      gap = true
      k++
      continue
    }
    const cp = text.codePointAt(k)
    const ch = String.fromCodePoint(cp)
    emit(ch, k, k + ch.length)
    k += ch.length
  }
  return { folded: out.join(''), origin, originEnd, placeholders, spans }
}
