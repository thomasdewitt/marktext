// Matching brackets in code and math. With the caret just after a bracket (or,
// failing that, just before one), it and its partner are marked mt-bracket; a
// bracket with no partner, or a partner of the wrong kind, is marked
// mt-bracket-unmatched.
//
// Only where a layer says the text is code or math (`regionAt`); prose is left
// alone. A region says how its text is read:
//
//   { from, to }         the stretch of the document a partner is looked for in
//   tex: true            TeX: \{ \} \[ \] \( \) are brackets that pair with each
//                        other and not with { } [ ] ( ); \left. and \right. are an
//                        open and a close of any kind (the `.` is marked); `%`
//                        starts a comment, whose brackets do not count; any other
//                        command is skipped whole, so \\[2pt] is a bracket after \\.
//   interval: true       ( and [ may close with ) or ], as in [0, 1)

import { ViewPlugin } from '@codemirror/view'
import { toDecorationSet } from './decorationSet'

// How far either side of the caret a partner is looked for.
const REACH = 20000

const OPENS = { '(': ')', '[': ']', '{': '}' }
const CLOSES = { ')': '(', ']': '[', '}': '{' }

const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')

/**
 * The brackets of `text`, in order: [{ from, to, open, kind }], offsets in
 * `text`. `kind` is the opening character, `\{` for an escaped one, or `.`.
 */
export const bracketsIn = (text, { tex = false } = {}) => {
  const out = []
  const n = text.length
  for (let i = 0; i < n; i++) {
    const c = text[i]
    if (tex && c === '%') {
      const end = text.indexOf('\n', i)
      if (end < 0) break
      i = end
    } else if (tex && c === '\\') {
      const next = text[i + 1]
      if (next in OPENS || next in CLOSES) {
        const open = next in OPENS
        out.push({ from: i, to: i + 2, open, kind: '\\' + (open ? next : CLOSES[next]) })
        i++
      } else if (next !== undefined && isLetter(next)) {
        let end = i + 1
        while (end < n && isLetter(text[end])) end++
        const name = text.slice(i + 1, end)
        if ((name === 'left' || name === 'right') && text[end] === '.') {
          out.push({ from: end, to: end + 1, open: name === 'left', kind: '.' })
          end++
        }
        i = end - 1
      } else {
        i++ // \\, \%, \$, ...
      }
    } else if (c in OPENS) {
      out.push({ from: i, to: i + 1, open: true, kind: c })
    } else if (c in CLOSES) {
      out.push({ from: i, to: i + 1, open: false, kind: CLOSES[c] })
    }
  }
  return out
}

const pairs = (open, close, interval) =>
  open.kind === close.kind ||
  open.kind === '.' ||
  close.kind === '.' ||
  (interval && (open.kind === '(' || open.kind === '[') && (close.kind === '(' || close.kind === '['))

/**
 * The partner of the bracket at `index` in `brackets` (from `bracketsIn`):
 * { partner, matched } where `partner` is the bracket at the same depth on the
 * other side, or null when there is none, and `matched` whether the two are a
 * pair.
 */
export const partnerOf = (brackets, index, { interval = false } = {}) => {
  const bracket = brackets[index]
  const step = bracket.open ? 1 : -1
  let depth = 0
  for (let i = index + step; i >= 0 && i < brackets.length; i += step) {
    if (brackets[i].open === bracket.open) {
      depth++
    } else if (depth > 0) {
      depth--
    } else {
      const [open, close] = bracket.open ? [bracket, brackets[i]] : [brackets[i], bracket]
      return { partner: brackets[i], matched: pairs(open, close, interval) }
    }
  }
  return { partner: null, matched: false }
}

// A bracket can end just before the caret, or start just after it (\{ starts with its backslash).
const ENDS_BRACKET = /[()[\]{}.]/
const STARTS_BRACKET = /[()[\]{}.\\]/

/**
 * What to mark for the caret positions of `state`: [{ from, to, class }].
 *
 * @param {import('@codemirror/state').EditorState} state
 * @param {(state, at: number) => ({ from: number, to: number, tex?: boolean, interval?: boolean } | null)} regionAt
 *   The code or math region the character at `at` is in, or null when it is in prose.
 */
export const matchingBrackets = (state, regionAt) => {
  const out = []
  for (const range of state.selection.ranges) {
    if (!range.empty) continue
    // The bracket before the caret first, then the one after.
    for (const before of [true, false]) {
      const head = range.head
      const at = before ? head - 1 : head // a character of the bracket
      if (at < 0 || at >= state.doc.length) continue
      const char = state.sliceDoc(at, at + 1)
      if (!(before ? ENDS_BRACKET : STARTS_BRACKET).test(char)) continue
      const region = regionAt(state, at)
      if (!region || at < region.from || at >= region.to) continue
      if ((char === '.' || char === '\\') && !region.tex) continue
      const from = Math.max(region.from, at - REACH)
      const to = Math.min(region.to, at + REACH)
      const brackets = bracketsIn(state.sliceDoc(from, to), region)
      const index = brackets.findIndex((bracket) => (before ? bracket.to : bracket.from) === head - from)
      if (index < 0) continue
      const bracket = brackets[index]
      const { partner, matched } = partnerOf(brackets, index, region)
      if (partner && matched) {
        out.push({ from: from + bracket.from, to: from + bracket.to, class: 'mt-bracket' })
        out.push({ from: from + partner.from, to: from + partner.to, class: 'mt-bracket' })
      } else {
        out.push({ from: from + bracket.from, to: from + bracket.to, class: 'mt-bracket-unmatched' })
        if (partner) out.push({ from: from + partner.from, to: from + partner.to, class: 'mt-bracket-unmatched' })
      }
      break
    }
  }
  return out
}

/**
 * Bracket matching for a language layer.
 *
 * @param {(state, at: number) => object | null} regionAt See `matchingBrackets`.
 */
export const bracketMatching = (regionAt) =>
  ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = toDecorationSet(matchingBrackets(view.state, regionAt))
      }

      update(update) {
        if (update.docChanged || update.selectionSet) {
          this.decorations = toDecorationSet(matchingBrackets(update.state, regionAt))
        }
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
