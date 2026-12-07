// LaTeX markup hidden where the selection is not, as Markdown's is (latex/index.js,
// HIDE_MARKS): the command and braces of styled text, \url, \verb and escapes
// while neither end of the selection is inside or beside them, a heading's
// while neither end is on its line, and an \href's braces while no end is in
// or beside the link, its address while no end is in or beside the address.

import { describe, expect, it } from 'vitest'
import { decorations } from '@/editor/languages/latex'
import { rng } from '../fuzz/markdownGen.mjs'
import { latexState, marked } from './latexHelpers'

/** The hidden pieces of a text with | at the caret, or «…| around a selection. */
const hidden = (text) => {
  const anchor = text.indexOf('«')
  if (anchor < 0) {
    const head = text.indexOf('|')
    return marked(latexState(text.replace('|', ''), head), 'hidden')
  }
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  return marked(latexState(plain.replace('|', ''), [anchor, head]), 'hidden')
}

describe('LaTeX layer: hidden marks', () => {
  it('hides the markup of styled text, \\url, \\verb and escapes while the caret is away', () => {
    expect(hidden('An \\emph{a} \\textbf{b} \\texttt{c} \\underline{d} {\\em e} \\url{https://x.org} \\verb+v+ 5\\% f.|')).toEqual([
      '\\emph{', '}', '\\textbf{', '}', '\\texttt{', '}', '\\underline{', '}', '{\\em ', '}', '\\url{', '}', '\\verb+', '+', '\\'
    ])
  })

  it('shows the markup of a span while the caret is inside it or beside it, and only of that span', () => {
    expect(hidden('\\emph{a|b} \\textbf{c}')).toEqual(['\\textbf{', '}'])
    expect(hidden('|\\emph{ab} \\textbf{c}')).toEqual(['\\textbf{', '}'])
    expect(hidden('\\emph{ab}| \\textbf{c}')).toEqual(['\\textbf{', '}'])
    expect(hidden('x | \\emph{ab} \\textbf{c}')).toEqual(['\\emph{', '}', '\\textbf{', '}'])
    expect(hidden('a \\url{https://x|.org} b')).toEqual([])
    expect(hidden('5\\|% b')).toEqual([])
  })

  it('shows the markup of each span the caret is in, inner and outer', () => {
    expect(hidden('\\textbf{a \\emph{b} c|}')).toEqual(['\\emph{', '}'])
    expect(hidden('\\textbf{a \\emph{b|} c}')).toEqual([])
  })

  it('shows the markup of the spans that the anchor and the head are in, and hides that of a span the selection covers', () => {
    expect(hidden('\\emph{«a} \\textbf{b} \\texttt{c|}')).toEqual(['\\textbf{', '}'])
    expect(hidden('«a \\emph{b} c|')).toEqual(['\\emph{', '}'])
  })

  it("hides a heading's command and braces while the caret is on another line", () => {
    expect(hidden('\\section{Title}\n\nx|')).toEqual(['\\section{', '}'])
    expect(hidden('\\section{Ti|tle}\n\nx')).toEqual([])
    expect(hidden('\\section*[Short]{Title} \\label{sec:t}\n\nx|')).toEqual(['\\section*[Short]{', '}'])
    expect(hidden('\\section*[Short]{Title} \\label{sec:|t}\n\nx')).toEqual([])
  })

  it("shows an \\href's braces while the caret is in its text, and its address only while the caret is at it", () => {
    const link = 'See \\href{https://x.org}{the site} now.'
    const at = (offset) => hidden(link.slice(0, offset) + '|' + link.slice(offset))
    const start = link.indexOf('\\href')
    const textOpen = link.indexOf('{the')
    const end = link.indexOf(' now')
    expect(at(link.length)).toEqual(['\\href{https://x.org}', '{', '}'])
    expect(at(textOpen + 5)).toEqual(['\\href{https://x.org}'])
    expect(at(textOpen + 1)).toEqual(['\\href{https://x.org}'])
    expect(at(end)).toEqual(['\\href{https://x.org}'])
    expect(at(textOpen)).toEqual([])
    expect(at(link.indexOf('x.org'))).toEqual([])
    expect(at(start)).toEqual([])
    expect(at(start - 1)).toEqual(['\\href{https://x.org}', '{', '}'])
    expect(marked(latexState(link), 'mt-link')).toEqual(['the site'])
  })

  it('keeps everything hidden for a selection from before an \\href to after it', () => {
    expect(hidden('«See \\href{https://x.org}{the site} now|.')).toEqual(['\\href{https://x.org}', '{', '}'])
  })

  it('keeps the markup of a group that does not close on its line, of plain braces, and of citations and references', () => {
    expect(hidden('x \\emph{open\n\ny|')).toEqual([])
    expect(hidden('\\section{Open\n\ny|')).toEqual([])
    expect(hidden('{T}he \\citet{a}, \\ref{b} and \\eqref{c}.\n\nx|')).toEqual([])
  })

  it('never hides markup that an end of a random selection is in or beside', () => {
    const PIECES = [
      '\\emph{', '\\textbf{', '{\\em ', '{', '}', '\\href{https://x.org}{', '\\url{https://y.org}', '\\verb+v+', '\\section{',
      '\\section*[S]{', '\\%', '\\_', '\\\\', '$x$', '\\(y\\)', '\\citep{k}', '% note', '\n', '\n\n', 'text ', 'a', ' ',
      '\\begin{itemize}\n', '\\item ', '\\end{itemize}\n', '\\begin{equation}\n', '\\end{equation}\n'
    ]
    const seeds = Number(process.env.MT_LATEX_FUZZ_SEEDS || 300)
    let hiddenCount = 0
    for (let seed = 1; seed <= seeds; seed++) {
      const r = rng(seed)
      const doc = Array.from({ length: r.int(1, 40) }, () => r.pick(PIECES)).join('')
      const ends = [r.int(0, doc.length), r.int(0, doc.length)]
      const state = latexState(doc, ends)
      for (const spec of decorations(state, 0, doc.length).filter((spec) => spec.hide)) {
        const where = `seed ${seed}, ends ${ends}, hidden ${JSON.stringify(state.sliceDoc(spec.from, spec.to))} at ${spec.from}`
        expect(spec.to > spec.from, where).toBe(true)
        expect(state.doc.lineAt(spec.from).to >= spec.to, where).toBe(true)
        for (const end of ends) expect(spec.from <= end && end <= spec.to, where).toBe(false)
        hiddenCount++
      }
    }
    // The documents do hide things.
    expect(hiddenCount).toBeGreaterThan(seeds)
  })
})
