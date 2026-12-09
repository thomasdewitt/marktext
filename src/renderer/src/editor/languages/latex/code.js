// Code and math in a .tex file, for colours and bracket matching.
//
// The body of a minted or lstlisting environment is coloured by the language
// its \begin line names: \begin{minted}{python}, \begin{lstlisting}[language=Python]
// (../code.js). Brackets are matched (../brackets.js) in the body of a
// verbatim environment, read as code; in the lines shown as source (the
// preamble, environments, display math), read as TeX; and in an inline formula.
// Prose is left alone.

import { scanLine } from './scan'
import { codeLanguage, codeTokens } from '../code'

// How many lines up or down a region is followed.
const REACH_LINES = 500

const COLOURED = { minted: /^\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/, lstlisting: /^\s*\[[^\]]*?\blanguage\s*=\s*(?:\[[^\]]*\])?\s*\{?([\w+#-]+)/i }

const lineState = (structure, number) => structure.lines[number - 1]
const inVerbatim = (structure, number) => lineState(structure, number).mode === 'verbatim'

/**
 * The body of the verbatim environment line `number` starts inside:
 * { from, to, beginLine, env }, `to` where its \end is (or the end of the
 * last line followed). Null when the line does not start inside one.
 */
const verbatimBody = (state, structure, number) => {
  if (!inVerbatim(structure, number)) return null
  const doc = state.doc
  const env = lineState(structure, number).env
  let first = number
  while (first > 1 && number - first < REACH_LINES && inVerbatim(structure, first - 1)) first--
  const beginLine = first - 1 // the line of \begin, which starts outside
  let last = number
  while (last < doc.lines && last - number < REACH_LINES && inVerbatim(structure, last + 1)) last++
  const lastLine = doc.line(last)
  const end = lastLine.text.indexOf('\\end{' + env + '}')
  return { from: doc.line(first).from, to: end >= 0 ? lastLine.from + end : lastLine.to, beginLine, env }
}

/** The language a coloured environment's \begin line names, or null. */
const bodyLanguage = (state, body) => {
  const base = body.env.endsWith('*') ? body.env.slice(0, -1) : body.env
  if (!(base in COLOURED) || body.beginLine < 1) return null
  const text = state.doc.line(body.beginLine).text
  const begin = text.indexOf('\\begin{' + body.env + '}')
  if (begin < 0) return null
  const tag = COLOURED[base].exec(text.slice(begin + body.env.length + 8))?.[1]
  return tag ? codeLanguage(tag) : null
}

/**
 * The colours of the minted and lstlisting bodies over the lines that
 * [from, to] touches: [{ from, to, class }].
 */
export const codeColours = (state, structure, from, to) => {
  const doc = state.doc
  const out = []
  const rangeFrom = doc.lineAt(from).from
  const rangeTo = doc.lineAt(to).to
  const last = doc.lineAt(to).number
  for (let number = doc.lineAt(from).number; number <= last; number++) {
    const body = verbatimBody(state, structure, number)
    if (!body) continue
    const lang = bodyLanguage(state, body)
    if (lang) {
      for (const token of codeTokens(state.sliceDoc(body.from, body.to), lang)) {
        const markFrom = Math.max(rangeFrom, body.from + token.from)
        const markTo = Math.min(rangeTo, body.from + token.to)
        if (markTo > markFrom) out.push({ from: markFrom, to: markTo, class: token.class })
      }
    }
    number = doc.lineAt(Math.max(body.from, body.to)).number
  }
  return out
}

/** The marks scanLine gives a line: its tokens, and whether it is a source line. */
const scanned = (state, structure, number) => {
  const tokens = []
  scanLine(state.doc.line(number).text, lineState(structure, number), tokens)
  return { tokens, source: tokens.some((token) => token.line === 'mt-source') }
}

// A source line that is TeX: not the body of a verbatim environment.
const isTexSource = (state, structure, number) =>
  !inVerbatim(structure, number) && scanned(state, structure, number).source

/**
 * The code or math the character at `at` is in, for ../brackets.js:
 * { from, to, tex?, interval? }, or null in prose.
 */
export const bracketRegion = (state, structure, at) => {
  const doc = state.doc
  const line = doc.lineAt(at)
  const body = verbatimBody(state, structure, line.number)
  if (body) return at < body.to ? { from: body.from, to: body.to } : null
  const { tokens, source } = scanned(state, structure, line.number)
  if (source) {
    let first = line.number
    while (first > 1 && line.number - first < REACH_LINES && isTexSource(state, structure, first - 1)) first--
    let last = line.number
    while (last < doc.lines && last - line.number < REACH_LINES && isTexSource(state, structure, last + 1)) last++
    return { from: doc.line(first).from, to: doc.line(last).to, tex: true, interval: true }
  }
  // An inline formula, or display math inside a paragraph.
  const offset = at - line.from
  const formula = tokens.find((token) => (token.math || token.class === 'mt-tex') && token.from <= offset && offset < token.to)
  return formula ? { from: line.from + formula.from, to: line.from + formula.to, tex: true, interval: true } : null
}
