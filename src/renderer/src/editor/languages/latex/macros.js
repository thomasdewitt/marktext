// The math macros a document defines, for KaTeX.
//
// Reads \newcommand, \renewcommand, \providecommand, \DeclareMathOperator
// and \def wherever they are (outside comments), and turns them into KaTeX's
// `macros` option: { '\\R': '\\mathbb{R}', '\\norm': '\\left\\|#1\\right\\|' }.
// A \newcommand with a default for its first argument is left out: KaTeX's
// macros cannot have an optional argument, so formulas using it stay source.
// A few commands that document classes define come first (CLASS_MACROS).

const DEFINITION = /\\(?:(new|renew|provide)command\*?|DeclareMathOperator(\*?)|def)(?![A-Za-z@])/g

// Commands a document class defines for the document, which KaTeX does not
// know. copernicus.cls (ACP and the other EGU journals) writes units as
// \unit{km\,s^{-1}}, upright. A document's own definition replaces these.
const CLASS_MACROS = Object.freeze({ '\\unit': '\\mathrm{#1}' })

/** Where the comment on the line holding `at` starts, or -1. */
const commentBefore = (text, at) => {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1
  for (let k = lineStart; k < at; k++) {
    const c = text[k]
    if (c === '\\') k++
    else if (c === '%') return k
  }
  return -1
}

const skipWhite = (text, i) => {
  while (i < text.length && /\s/.test(text[i])) i++
  return i
}

/** The index of the brace closing the one at `open`, or -1. */
const closingBrace = (text, open) => {
  let depth = 0
  for (let k = open; k < text.length; k++) {
    const c = text[k]
    if (c === '\\') k++
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return k
  }
  return -1
}

/** A command name at `i`, `\name` or `{\name}`: { name, to } or null. */
const commandName = (text, i) => {
  const braced = text[i] === '{'
  const start = braced ? skipWhite(text, i + 1) : i
  const match = /^\\(?:[A-Za-z@]+|[^A-Za-z@\s])/.exec(text.slice(start, start + 100))
  if (!match) return null
  let to = start + match[0].length
  if (braced) {
    to = skipWhite(text, to)
    if (text[to] !== '}') return null
    to++
  }
  return { name: match[0], to }
}

/**
 * Read the definition whose command (\newcommand, ...) ends at `p`.
 *
 * @returns {{ end: number, name?: string, body?: string }} Where reading
 *   stopped (the end of the text when the body is never closed), and the
 *   macro when the definition is complete and KaTeX can use it.
 */
const readDefinition = (text, p, isDef, isOperator) => {
  const command = commandName(text, skipWhite(text, p))
  if (!command) return { end: skipWhite(text, p) }
  p = command.to
  if (isDef) {
    // \def\name#1#2{...}: KaTeX counts the arguments from the body.
    while (/^#\d/.test(text.slice(p, p + 2))) p += 2
  } else if (!isOperator) {
    p = skipWhite(text, p)
    if (text[p] === '[') {
      const close = text.indexOf(']', p)
      if (close < 0) return { end: text.length }
      p = skipWhite(text, close + 1)
      if (text[p] === '[') return { end: p } // a default for the first argument
    }
  }
  p = skipWhite(text, p)
  if (text[p] !== '{') return { end: p }
  const close = closingBrace(text, p)
  if (close < 0) return { end: text.length }
  return { end: close + 1, name: command.name, body: text.slice(p + 1, close) }
}

/**
 * Find a document's macro definitions.
 *
 * @param {string} text The whole document.
 * @returns {{ macros: Record<string, string>, definitions: Array<[number, number]> }}
 *   The macros for KaTeX, and the stretch of text each definition was read
 *   from. Unfinished ones are included (an unclosed body runs to the end), so
 *   that the edit that finishes one can be noticed.
 */
export const findMacros = (text) => {
  const macros = { ...CLASS_MACROS }
  const definitions = []
  DEFINITION.lastIndex = 0
  let found
  while ((found = DEFINITION.exec(text))) {
    const at = found.index
    if (commentBefore(text, at) >= 0) continue
    const isOperator = found[0].startsWith('\\DeclareMathOperator')
    const { end, name, body } = readDefinition(text, DEFINITION.lastIndex, found[0] === '\\def', isOperator)
    definitions.push([at, end])
    if (name === undefined || (found[1] === 'provide' && name in macros)) continue
    macros[name] = isOperator ? `\\operatorname${found[2]}{${body}}` : body
  }
  return { macros, definitions }
}

/** Whether some text could hold (part of) a definition's command. */
export const mentionsDefinition = (text) =>
  text.includes('command') || text.includes('MathOperator') || text.includes('\\def')

/** Whether two macro tables define the same. */
export const sameMacros = (a, b) => {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => b[key] === a[key])
}
