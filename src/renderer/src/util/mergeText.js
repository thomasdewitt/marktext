// Two versions of a text that began as the same one, made into one.

import { diff } from '@codemirror/merge'

// Lines as characters, so that a comparison of strings compares lines. The
// surrogates (0xD800 to 0xDFFF) are left out: they are not characters alone.
const FIRST_SURROGATE = 0xd800
const SURROGATES = 0x800
const MAX_LINES = 0x10000 - SURROGATES

const LIMITS = { scanLimit: 1000, timeout: 100 }

/**
 * Take the changes from `base` to `ours` and from `base` to `theirs` into one
 * text. Works line by line, and only when no line is in question: two changes
 * of the same line, or of lines next to each other, are for a person to look
 * at, unless they are the same change.
 *
 * @returns {string|null} The merged text, or null when the two do not go together.
 */
export const mergeText = (base, ours, theirs) => {
  const codes = new Map()
  const encode = (lines) => {
    let encoded = ''
    for (const line of lines) {
      if (!codes.has(line)) codes.set(line, codes.size)
      const code = codes.get(line)
      encoded += String.fromCharCode(code < FIRST_SURROGATE ? code : code + SURROGATES)
    }
    return encoded
  }
  const [baseLines, ourLines, theirLines] = [base, ours, theirs].map((text) => text.split('\n'))
  const [from, our, their] = [baseLines, ourLines, theirLines].map(encode)
  if (codes.size > MAX_LINES) return null

  const changesTo = (encoded, lines) =>
    diff(from, encoded, LIMITS).map(({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, lines: lines.slice(fromB, toB) }))
  const mine = changesTo(our, ourLines)
  const other = changesTo(their, theirLines)

  const isSame = (a, b) => a.from === b.from && a.to === b.to && a.lines.join('\n') === b.lines.join('\n')
  const merged = []
  let at = 0
  while (mine.length || other.length) {
    const [a, b] = [mine[0], other[0]]
    let next
    if (a && b && a.from <= b.to && b.from <= a.to) {
      if (!isSame(a, b)) return null
      next = mine.shift()
      other.shift()
    } else {
      next = !b || (a && a.from < b.from) ? mine.shift() : other.shift()
    }
    merged.push(...baseLines.slice(at, next.from), ...next.lines)
    at = next.to
  }
  merged.push(...baseLines.slice(at))
  return merged.join('\n')
}
