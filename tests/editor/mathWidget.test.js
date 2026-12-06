import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { MathWidget, inlineMath, mathSource, renderMath } from '@/editor/widgets/math'

describe('inline math widget', () => {
  it('renders TeX with KaTeX, and returns null for what KaTeX cannot render', () => {
    expect(renderMath('x^2')).toContain('class="katex"')
    expect(renderMath('\\nosuchcommand')).toBeNull()
    expect(renderMath('\\frac{a}{')).toBeNull()
  })

  it('renders mhchem formulas', () => {
    expect(renderMath('\\ce{H2O}')).toContain('katex')
  })

  it('uses the macros it is given, and caches per set of macros', () => {
    const macros = { '\\Rset': '\\mathbb{R}' }
    const html = renderMath('\\Rset', macros)
    expect(html).toContain('mathbb')
    expect(renderMath('\\Rset', macros)).toBe(html)
    expect(renderMath('\\Rset')).toBeNull()
  })

  it('does not let \\gdef in one formula change the macros for the others', () => {
    const macros = {}
    renderMath('\\gdef\\leak{1} x', macros)
    expect(macros).toEqual({})
    expect(renderMath('\\leak', macros)).toBeNull()
  })

  it('compares widgets by their formula, so the editor reuses their DOM', () => {
    const html = renderMath('a')
    expect(new MathWidget('a', html).eq(new MathWidget('a', html))).toBe(true)
    expect(new MathWidget('a', html).eq(new MathWidget('b', renderMath('b')))).toBe(false)
  })

  it('replaces the formula when the selection is away, and shows its source when it touches', () => {
    const doc = 'so $x$ holds'
    const formula = { from: 3, to: 6, contentFrom: 4, contentTo: 5 }
    const at = (caret) => EditorState.create({ doc, selection: EditorSelection.cursor(caret) })
    const [replaced] = inlineMath(at(0), formula)
    expect(replaced.from).toBe(3)
    expect(replaced.to).toBe(6)
    expect(replaced.widget.tex).toBe('x')
    expect(inlineMath(at(3), formula)).toEqual(mathSource(3, 6, 4, 5))
    expect(inlineMath(at(6), formula)).toEqual(mathSource(3, 6, 4, 5))
  })

  it('marks source math as delimiters and TeX', () => {
    expect(mathSource(3, 6, 4, 5)).toEqual([
      { from: 3, to: 4, class: 'mt-syntax' },
      { from: 4, to: 5, class: 'mt-math' },
      { from: 5, to: 6, class: 'mt-syntax' }
    ])
  })
})
