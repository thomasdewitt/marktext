// The text of a blog page's article as sync reads it, and the click context
// at a point in it (see match.js).
//
// Works on DOM nodes through nodeType, nodeValue, tagName, classList,
// childNodes and parentNode only, so the preview's preload can give it the
// page's own nodes and the tests nodes parsed from the exporter's HTML.

import { PLACEHOLDER } from '../latex/syncMatch'

const TEXT = 3
const ELEMENT = 1
const COMMENT = 8

/**
 * The top-level elements of the article body inside `container` (the page's
 * `div.body.markup`): those between the `marktext:body:begin …` and
 * `marktext:body:end` comments MarkText writes, or all of its element
 * children when the page has no markers yet.
 */
export const bodyElements = (container) => {
  if (!container) return []
  const nodes = [...container.childNodes]
  const isMarker = (node, marker) => node.nodeType === COMMENT && node.nodeValue.trim().startsWith(marker)
  const begin = nodes.findIndex((node) => isMarker(node, 'marktext:body:begin'))
  const end = nodes.findIndex((node) => isMarker(node, 'marktext:body:end'))
  const inside = begin !== -1 && end > begin ? nodes.slice(begin + 1, end) : nodes
  return inside.filter((node) => node.nodeType === ELEMENT)
}

// Elements whose edges separate words even with no space in the markup.
const BREAKING = /^(P|LI|DIV|BR|TD|TH|TR|H[1-6]|FIGCAPTION|FIGURE|PRE|BLOCKQUOTE|SECTION|OL|UL|TABLE|THEAD|TBODY|DT|DD|DL|SUMMARY|DETAILS|HR)$/
// Elements whose text is not shown, or not part of the article's prose.
const IGNORED = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IFRAME|INPUT|BUTTON|SELECT|TEXTAREA|SVG|svg)$/

const hasClass = (node, name) => Boolean(node.classList && node.classList.contains(name))

// Shown as something the note does not spell out: a picture, the number of a
// footnote reference (with the tooltip footnotes.js puts inside it).
const isGenerated = (node) => node.tagName === 'IMG' || hasClass(node, 'footnote-ref')

/**
 * The article's text: what the reader sees, in order. Math is KaTeX's glyphs
 * (its MathML copy is left out); a footnote reference or a picture is one
 * PLACEHOLDER; the edge of a block is a line break.
 *
 * @param {object[]} elements The nodes to read, in order: the page title's
 *   element, then the article's top-level elements.
 * @returns {{text: string, pieces: Array<{start: number, node: object, length: number}>}}
 *   `pieces` are the text nodes and placeholder elements, in order, with
 *   where each starts in `text`.
 */
export const readPage = (elements) => {
  const out = []
  let length = 0
  const pieces = []
  const add = (string, node) => {
    if (node) pieces.push({ start: length, node, length: string.length })
    out.push(string)
    length += string.length
  }
  const walk = (node) => {
    if (node.nodeType === TEXT) {
      if (node.nodeValue) add(node.nodeValue, node)
      return
    }
    if (node.nodeType !== ELEMENT || IGNORED.test(node.tagName) || hasClass(node, 'katex-mathml')) return
    // A footnote's links back to its citations (↩︎, numbered when it is cited
    // more than once) are not in the note.
    if (hasClass(node, 'footnote-back')) return
    if (isGenerated(node)) {
      add(PLACEHOLDER, node)
      return
    }
    const breaking = BREAKING.test(node.tagName)
    if (breaking) add('\n')
    for (const child of node.childNodes || []) walk(child)
    if (breaking) add('\n')
  }
  for (const element of elements) {
    walk(element)
    add('\n')
  }
  return { text: out.join(''), pieces }
}

const contains = (ancestor, node) => {
  for (let n = node; n; n = n.parentNode) if (n === ancestor) return true
  return false
}

// The last piece starting at or before `index`.
const pieceAt = (pieces, index) => {
  let lo = 0
  let hi = pieces.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (pieces[mid].start <= index) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * The index in the page's text of a DOM point (a node and an offset, as a
 * Range or `caretRangeFromPoint` gives it), or -1 when the point is not in
 * the text read.
 */
export const indexAtPoint = (page, node, offset) => {
  const { pieces } = page
  if (!pieces.length || !node) return -1
  // A text node, or inside a placeholder's element.
  for (const piece of pieces) {
    if (piece.node === node) return piece.start + Math.min(Math.max(offset, 0), piece.length)
    if (piece.length === 1 && piece.node.nodeType === ELEMENT && contains(piece.node, node)) return piece.start
  }
  // An element and a child index: the first piece at or after that child.
  if (node.nodeType === ELEMENT) {
    const children = node.childNodes || []
    for (let c = Math.max(0, offset); c < children.length; c++) {
      const hit = pieces.find((p) => contains(children[c], p.node))
      if (hit) return hit.start
    }
    // Past the last child: after the last piece inside the element.
    for (let p = pieces.length - 1; p >= 0; p--) {
      if (contains(node, pieces[p].node)) return pieces[p].start + pieces[p].length
    }
  }
  return -1
}

/**
 * The DOM point at index `index` of the page's text: `{ node, offset }` in a
 * text node, or `{ node, offset: 0, generated: true }` on a placeholder's
 * element. At a line break between blocks: the start of the next piece.
 */
export const pointAtIndex = (page, index) => {
  const { pieces } = page
  if (!pieces.length) return null
  let k = pieceAt(pieces, index)
  let piece = pieces[k]
  if (index > piece.start + piece.length && k + 1 < pieces.length) piece = pieces[++k]
  if (index < piece.start) index = piece.start
  if (piece.length === 1 && piece.node.nodeType === ELEMENT) return { node: piece.node, offset: 0, generated: true }
  return { node: piece.node, offset: Math.min(index - piece.start, piece.length) }
}

const WORD = new RegExp(`${PLACEHOLDER}|[^\\s${PLACEHOLDER}]+`, 'g')

/**
 * The click context at index `index` of the page's text: the word there, the
 * boundary in it, and up to `reach` words either side (see
 * docs/dev/NEW_EDITOR.md), with `fraction`, how far through the text it is.
 */
export const contextAtIndex = (page, index, reach = 15) => {
  const { text } = page
  const words = []
  let m
  WORD.lastIndex = 0
  while ((m = WORD.exec(text))) words.push({ start: m.index, end: m.index + m[0].length, text: m[0] })
  if (!words.length) return null
  // The word holding the index; between words, the next one (or the last).
  let w = words.findIndex((x) => index < x.end)
  if (w === -1) w = words.length - 1
  if (index < words[w].start && w > 0 && words[w - 1].end === index) w--
  const word = words[w]
  const offset = Math.min(Math.max(index - word.start, 0), word.text.length)
  return {
    word: word.text,
    offset,
    before: words.slice(Math.max(0, w - reach), w).map((x) => x.text),
    after: words.slice(w + 1, w + 1 + reach).map((x) => x.text),
    fraction: text.length ? index / text.length : 0
  }
}
