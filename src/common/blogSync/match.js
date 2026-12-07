// Sync between a blog page and its markdown note, to the character, in both
// directions.
//
// Cmd/Ctrl-click on the page: the preview's preload reads the article's text
// (page.js) and sends the click context, the words around the click; the
// editor finds them in the note and puts the caret there
// (`noteIndexOfClick`). The other way, the editor sends the context of the
// caret (`noteContextAt`) and the preload finds it in the page
// (`pageIndexOfContext`).
//
// Both sides are folded alike (foldMarkdown.js for the note, `foldPlain` for
// the page) and the context aligned with the fold character by character,
// as LaTeX sync does with a PDF (src/common/latex/syncMatch.js). The page
// follows the editor's text a moment behind it (and not at all while saves to
// it are held), so the two may differ; matching text rather than positions
// absorbs that.
//
// Imported by the editor and by the blog preview's preload, so it imports
// nothing outside src/common.

import { caretIndex, caretOnPage, contextAt, findContext, foldPlain, PLACEHOLDER, selfScore } from '../latex/syncMatch'
import { foldMarkdown } from './foldMarkdown'

// The folded form of a note, memoised for the last few texts seen.
const folds = []
const foldedNote = (text) => {
  const found = folds.find((f) => f.text === text)
  if (found) return found.fold
  const fold = foldMarkdown(text)
  folds.unshift({ text, fold })
  if (folds.length > 3) folds.pop()
  return fold
}

// The folded page text of a page read by `readPage`, memoised per page.
const pageFolds = new WeakMap()
const foldedPage = (page) => {
  let fold = pageFolds.get(page)
  if (!fold) {
    fold = foldPlain(page.text)
    pageFolds.set(page, fold)
  }
  return fold
}

// The search starts where the context's `fraction` points, which on Thomas's
// posts is within 80 folded characters of the place: NEAR either side, then
// (unless the words were found there all but whole) REACH either side (about
// 500 words), and then the places elsewhere that hold the clicked word (see
// `findContext`). Of copies of the same words, the nearest wins.
const NEAR = 600
const REACH = 3000
// The share of the most an alignment could score that ends the search near.
const STRONG = 0.8

const windowAt = (length, fraction, reach) => {
  if (length <= 2 * reach || typeof fraction !== 'number') return { from: 0, to: length, prefer: null }
  const centre = Math.round(Math.min(Math.max(fraction, 0), 1) * length)
  const from = Math.max(0, Math.min(centre - reach, length - 2 * reach))
  return { from, to: from + 2 * reach, prefer: [centre, centre] }
}

const search = (fold, context) => {
  const length = fold.folded.length
  const near = windowAt(length, context.fraction, NEAR)
  if (near.to - near.from < length) {
    const found = findContext(fold, context, { ...near, elsewhere: false })
    if (found && found.result.score >= STRONG * selfScore(found.q)) return found
  }
  return findContext(fold, context, windowAt(length, context.fraction, REACH))
}

// Characters stepped over to reach a clicked word the note writes as markup
// or a command (a symbol): spaces, emphasis, code, math delimiters.
const MARKUP = /[\s{}$~^_*`>#|]/

/**
 * Where in the note a click on the page was.
 *
 * @param {string} text The note (the live buffer).
 * @param {{word: string, offset: number, before: string[], after: string[], fraction?: number}} context
 *   From `contextAtIndex` (page.js).
 * @returns {{index: number, kind: string} | null} The index in `text` the
 *   caret goes to, and what it is in: 'text', 'math', or what a placeholder
 *   stands for ('footnote', 'image', 'eqnum', 'ref'). null when the words are
 *   not in the note.
 */
export const noteIndexOfClick = (text, context) => {
  if (!context || !context.word) return null
  const fold = foldedNote(text)
  if (!fold.folded.length) return null
  const found = search(fold, context)
  return found ? caretIndex(text, fold, found, { between: MARKUP }) : null
}

/**
 * The click context the page would give for index `index` of the note, so
 * that `pageIndexOfContext` can find it on the page. Inside a footnote
 * reference or an image, the word is PLACEHOLDER: the number or picture the
 * page shows there.
 *
 * @returns {{word: string, offset: number, before: string[], after: string[], fraction: number} | null}
 */
export const noteContextAt = (text, index, reach = 15) => {
  const fold = foldedNote(text)
  const context = contextAt(text, fold, index, reach, ['footnote', 'image', 'ref', 'eqnum'])
  if (!context) return null
  // How far through the folded note the index is.
  let lo = 0
  let hi = fold.origin.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (fold.origin[mid] < index) lo = mid + 1
    else hi = mid
  }
  return { ...context, fraction: fold.folded.length ? lo / fold.folded.length : 0 }
}

/**
 * Where on the page a context from `noteContextAt` is.
 *
 * @param {{text: string}} page From `readPage` (page.js).
 * @returns {{index: number, generated: boolean} | null} The index in
 *   `page.text` of the caret; `generated` when it is a placeholder's (a
 *   footnote number, a picture).
 */
export const pageIndexOfContext = (page, context) => {
  if (!context || !context.word) return null
  const fold = foldedPage(page)
  if (!fold.folded.length) return null
  const found = search(fold, context)
  if (!found) return null
  const at = caretOnPage(fold.folded, context, found)
  if (!at) return null
  const o = fold.origin[at.j]
  if (page.text[o] === PLACEHOLDER) return { index: o, generated: true }
  // After a character: past all of its code units.
  const width = at.after ? String.fromCodePoint(page.text.codePointAt(o)).length : 0
  return { index: o + width, generated: false }
}
