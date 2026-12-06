import { describe, expect, it } from 'vitest'
import { findMacros } from '@/editor/languages/latex/macros'

// The document's own definitions, without the ones every document gets.
const macrosOf = (text) => {
  const { '\\unit': unit, ...own } = findMacros(text).macros
  return own
}

describe('LaTeX macros for KaTeX', () => {
  it('reads \\newcommand with and without braces around the name, and with arguments', () => {
    expect(macrosOf('\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand\\norm[1]{\\left\\|#1\\right\\|}')).toEqual({
      '\\R': '\\mathbb{R}',
      '\\norm': '\\left\\|#1\\right\\|'
    })
  })

  it('lets \\renewcommand replace and \\providecommand not replace an earlier definition', () => {
    const text = '\\newcommand{\\x}{a}\n\\renewcommand{\\x}{b}\n\\providecommand{\\x}{c}\n\\providecommand{\\y}{d}'
    expect(macrosOf(text)).toEqual({ '\\x': 'b', '\\y': 'd' })
  })

  it('turns \\DeclareMathOperator into \\operatorname, starred too', () => {
    expect(macrosOf('\\DeclareMathOperator{\\Tr}{Tr}\n\\DeclareMathOperator*{\\argmax}{arg\\,max}')).toEqual({
      '\\Tr': '\\operatorname{Tr}',
      '\\argmax': '\\operatorname*{arg\\,max}'
    })
  })

  it('reads \\def, with parameters', () => {
    expect(macrosOf('\\def\\eps{\\varepsilon}\n\\def\\pair#1#2{(#1, #2)}')).toEqual({
      '\\eps': '\\varepsilon',
      '\\pair': '(#1, #2)'
    })
  })

  it('reads a definition whose body spans lines and holds nested and escaped braces', () => {
    expect(macrosOf('\\newcommand{\\set}[1]{\\left\\{\n  #1 \\right\\}}')).toEqual({ '\\set': '\\left\\{\n  #1 \\right\\}' })
  })

  it('leaves out a \\newcommand with a default argument, which KaTeX cannot express', () => {
    expect(macrosOf('\\newcommand{\\d}[2][x]{\\frac{d#2}{d#1}}')).toEqual({})
  })

  it('skips commented-out definitions', () => {
    expect(macrosOf('% \\newcommand{\\R}{\\mathbb{R}}\n5\\% \\newcommand{\\Q}{\\mathbb{Q}}')).toEqual({ '\\Q': '\\mathbb{Q}' })
  })

  it('records where each definition is', () => {
    const text = 'x\n\\newcommand{\\R}{\\mathbb{R}} y'
    const { definitions } = findMacros(text)
    expect(definitions).toEqual([[2, text.indexOf(' y')]])
    // An unfinished one reaches to the end, so the brace that finishes it is noticed.
    const unfinished = '\\newcommand{\\R}{\\mathbb{R}\n\nText'
    expect(findMacros(unfinished).definitions).toEqual([[0, unfinished.length]])
  })

  it("defines copernicus.cls's \\unit, upright, unless the document defines it", () => {
    expect(findMacros('').macros['\\unit']).toBe('\\mathrm{#1}')
    expect(findMacros('\\renewcommand{\\unit}[1]{\\text{#1}}').macros['\\unit']).toBe('\\text{#1}')
  })

  it('ignores a definition still being typed', () => {
    expect(macrosOf('\\newcommand{\\R}{\\mathbb{R}')).toEqual({})
  })
})
