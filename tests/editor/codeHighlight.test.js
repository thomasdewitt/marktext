// Code in a named language is coloured by Prism's tokens (languages/code.js),
// in a Markdown fence and in a LaTeX minted or lstlisting body; and brackets
// are matched at the caret in code and math, never in prose (languages/brackets.js).

import { beforeAll, describe, expect, it } from 'vitest'
import { bracketsIn, matchingBrackets } from '@/editor/languages/brackets'
import { codeLanguage, codeTokens, loadCodeLanguage } from '@/editor/languages/code'
import { bracketRegion as markdownRegion } from '@/editor/languages/markdown/decorations'
import { bracketRegion as latexRegion } from '@/editor/languages/latex/code'
import { latexStructure } from '@/editor/languages/latex/structure'
import { marked as mdMarked, mdState } from './markdownHelpers'
import { latexState, marked as texMarked } from './latexHelpers'

const COLOURS = ['mt-code-keyword', 'mt-code-string', 'mt-code-comment', 'mt-code-number', 'mt-code-name']
const coloured = (marked, state) => Object.fromEntries(COLOURS.map((cls) => [cls.slice(8), marked(state, cls)]))

beforeAll(async () => {
  await loadCodeLanguage('python')
})

describe('code colours', () => {
  it('reads the language a block is tagged with as Prism names it', () => {
    expect(codeLanguage('python')).toBe('python')
    expect(codeLanguage('py')).toBe('python')
    expect(codeLanguage('{.python}')).toBe('python')
    expect(codeLanguage('Python title="x.py"')).toBe('python')
    expect(codeLanguage('js')).toBe('javascript')
    expect(codeLanguage('sh')).toBe('bash')
    expect(codeLanguage('text')).toBe(null)
    expect(codeLanguage('')).toBe(null)
  })

  it('is empty while a grammar loads, and coloured once it has', async () => {
    expect(codeTokens('x = 1', 'fortran')).toEqual([])
    await loadCodeLanguage('fortran')
    expect(codeTokens('x = 1', 'fortran')).toEqual([{ from: 4, to: 5, class: 'mt-code-number' }])
  })

  it('colours a Markdown fence by its info string, inside the source lines', () => {
    const state = mdState('Prose with def and "quotes" 1.\n\n```python\ndef f(a):  # note\n    return [a, "s", 1, len(a)]\n```\n', { caret: 0 })
    expect(coloured(mdMarked, state)).toEqual({
      keyword: ['def', 'return'],
      string: ['"s"'],
      comment: ['# note'],
      number: ['1'],
      name: ['f', 'len']
    })
  })

  it('leaves a fence plain with no language, or one Prism does not know', () => {
    for (const info of ['', 'text', 'nosuchlanguage']) {
      const state = mdState('```' + info + '\ndef f(a): return "s"\n```\n', { caret: 0 })
      expect(COLOURS.flatMap((cls) => mdMarked(state, cls))).toEqual([])
    }
  })

  it('colours the body of a minted or lstlisting environment by its language', () => {
    const doc = [
      '\\documentclass{article}',
      '\\begin{document}',
      'Prose def "x".',
      '\\begin{minted}[linenos]{python}',
      'def f():  # c',
      '    return "s"',
      '\\end{minted}',
      '\\begin{lstlisting}[frame=single, language=Python]',
      'import os',
      '\\end{lstlisting}',
      '\\begin{verbatim}',
      'def plain(): pass',
      '\\end{verbatim}',
      '\\end{document}'
    ].join('\n')
    const state = latexState(doc, 0)
    expect(coloured(texMarked, state)).toEqual({
      keyword: ['def', 'return', 'import'],
      string: ['"s"'],
      comment: ['# c'],
      number: [],
      name: ['f']
    })
  })
})

/** The text of each bracket mark, with `|` in the document at the caret. */
const brackets = (state, regionAt) =>
  matchingBrackets(state, regionAt)
    .sort((a, b) => a.from - b.from)
    .map((spec) => [state.sliceDoc(spec.from, spec.to), spec.class.replace('mt-bracket', '') || 'pair'])

const md = (text) => brackets(mdState(text), markdownRegion)
const tex = (text) => {
  const at = text.indexOf('|')
  const state = latexState(text.slice(0, at) + text.slice(at + 1), at)
  return brackets(state, (s, pos) => latexRegion(s, s.field(latexStructure), pos))
}

describe('bracket matching', () => {
  it('marks the bracket before the caret and its partner, else the one after', () => {
    expect(md('```\nf(a[1]|)\n```')).toEqual([['[', 'pair'], [']', 'pair']])
    expect(md('```\nf(a[1]|\n```')).toEqual([['[', 'pair'], [']', 'pair']])
    expect(md('```\nf|(a[1])\n```')).toEqual([['(', 'pair'], [')', 'pair']])
    expect(md('```\nf(a{|\n}\n```')).toEqual([['{', 'pair'], ['}', 'pair']])
  })

  it('marks a bracket with no partner, or the wrong one, as unmatched', () => {
    expect(md('```\nf(a]|\n```')).toEqual([['(', '-unmatched'], [']', '-unmatched']])
    expect(md('```\nf(|a\n```')).toEqual([['(', '-unmatched']])
  })

  it('looks only inside the code block', () => {
    expect(md('(\n\n```\nx)|\n```\n\n)')).toEqual([[')', '-unmatched']])
  })

  it('leaves prose and inline code alone', () => {
    expect(md('Prose (with|) brackets')).toEqual([])
    expect(md('Some `f(x|)` code')).toEqual([])
  })

  it('matches in Markdown math, with intervals and escaped braces', () => {
    expect(md('Take $x \\in [0, 1)|$ here')).toEqual([['[', 'pair'], [')', 'pair']])
    expect(md('$$\n\\{ a_{i}\\}|\n$$')).toEqual([['\\{', 'pair'], ['\\}', 'pair']])
    expect(md('$$\n\\{ a_{i}|\\}\n$$')).toEqual([['{', 'pair'], ['}', 'pair']])
  })

  it('matches across the lines of a LaTeX environment, as TeX', () => {
    expect(tex('\\begin{equation}\n  \\frac{a}{b|}\n\\end{equation}')).toEqual([['{', 'pair'], ['}', 'pair']])
    expect(tex('\\begin{align}\n  f = \\left\\{ x\n  \\right.|\n\\end{align}')).toEqual([['\\{', 'pair'], ['.', 'pair']])
    expect(tex('\\begin{align}\n  a \\\\[2pt]|\n\\end{align}')).toEqual([['[', 'pair'], [']', 'pair']])
    expect(tex('\\begin{align}\n  g(x % (\n  )|\n\\end{align}')).toEqual([['(', 'pair'], [')', 'pair']])
  })

  it('matches in the preamble and in an inline formula, not in prose', () => {
    expect(tex('\\usepackage[utf8]|{inputenc}\n\\begin{document}\nx\n\\end{document}')).toEqual([['[', 'pair'], [']', 'pair']])
    expect(tex('Some $f(x)|$ and \\emph{y}.')).toEqual([['(', 'pair'], [')', 'pair']])
    expect(tex('Some $f(x)$ and \\emph{y}|.')).toEqual([])
  })

  it('reads a verbatim body as code: backslashes and % are characters', () => {
    expect(tex('\\begin{verbatim}\nprint("\\(%")|\n\\end{verbatim}')).toEqual([['(', 'pair'], [')', 'pair']])
  })
})

describe('bracketsIn', () => {
  it('skips TeX commands, escapes and comments only in TeX', () => {
    const kinds = (text, options) => bracketsIn(text, options).map((b) => (b.open ? '' : '/') + b.kind)
    expect(kinds('\\left( a \\right) \\\\[x] \\{ % (', { tex: true })).toEqual(['(', '/(', '[', '/[', '\\{'])
    expect(kinds('\\left( % (')).toEqual(['(', '('])
  })
})
