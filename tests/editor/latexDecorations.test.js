import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { decorations } from '@/editor/languages/latex'
import { MathWidget } from '@/editor/widgets/math'
import { decorated, latexState, marked, sourceLines } from './latexHelpers'

describe('LaTeX layer: prose and inline markup', () => {
  it('leaves plain prose undecorated', () => {
    expect(decorated(latexState('Clouds are scale invariant over many decades.\n\nSo are rain fields.'))).toEqual([])
  })

  it('styles a section title as a heading and dims the command and braces', () => {
    expect(decorated(latexState('\\section{Introduction}'))).toEqual([
      ['\\section{', 'mt-syntax'],
      ['Introduction', 'mt-h1'],
      ['}', 'mt-syntax']
    ])
  })

  it('levels headings from the shallowest kind the document uses', () => {
    const paper = latexState('\\section{A}\n\\subsection{B}\n\\subsubsection*{C}')
    expect([...marked(paper, 'mt-h1'), ...marked(paper, 'mt-h2'), ...marked(paper, 'mt-h3')]).toEqual(['A', 'B', 'C'])
    const thesis = latexState('\\chapter{A}\n\\section{B}\n\\subsection{C}\n\\subsubsection{D}\n\\paragraph{E}')
    expect(marked(thesis, 'mt-h1')).toEqual(['A'])
    expect(marked(thesis, 'mt-h2')).toEqual(['B'])
    expect(marked(thesis, 'mt-h3')).toEqual(['C'])
    expect(marked(thesis, 'mt-h4')).toEqual(['D', 'E'])
  })

  it('dims a starred heading and its short title with the command', () => {
    expect(decorated(latexState('\\section*[Short]{A long title}'))).toEqual([
      ['\\section*[Short]{', 'mt-syntax'],
      ['A long title', 'mt-h1'],
      ['}', 'mt-syntax']
    ])
  })

  it("styles copernicus.cls's \\introduction and \\conclusions as headings", () => {
    expect(decorated(latexState('\\introduction\n\n\\section{Method}'))).toEqual([
      ['\\introduction', 'mt-h1'],
      ['\\section{', 'mt-syntax'],
      ['Method', 'mt-h1'],
      ['}', 'mt-syntax']
    ])
  })

  it('styles emphasis, bold and verbatim text and dims their markers', () => {
    const state = latexState('An \\emph{a} \\textit{b} \\textbf{c} \\texttt{d} \\textsl{e} word.')
    expect(marked(state, 'mt-em')).toEqual(['a', 'b', 'e'])
    expect(marked(state, 'mt-strong')).toEqual(['c'])
    expect(marked(state, 'mt-mono')).toEqual(['d'])
    expect(marked(state, 'mt-syntax')).toEqual([
      '\\emph{', '}', '\\textit{', '}', '\\textbf{', '}', '\\texttt{', '}', '\\textsl{', '}'
    ])
  })

  it('underlines the text of \\underline', () => {
    expect(decorated(latexState('\\underline{this}'))).toEqual([
      ['\\underline{', 'mt-syntax'],
      ['this', 'mt-underline'],
      ['}', 'mt-syntax']
    ])
  })

  it('styles old-style declarations to the end of their group', () => {
    const state = latexState('a {\\em stressed words} and {\\bf bold} b')
    expect(marked(state, 'mt-em')).toEqual(['stressed words'])
    expect(marked(state, 'mt-strong')).toEqual(['bold'])
  })

  it('nests styles: a formula and a citation inside emphasis', () => {
    const state = latexState('\\emph{as $x$ in \\citet{a}}', 0)
    expect(marked(state, 'mt-em')).toEqual(['as $x$ in \\citet{a}'])
    expect(marked(state, 'mt-chip')).toEqual(['a'])
    expect(decorated(state).some(([, what]) => what === 'widget x')).toBe(true)
  })

  it('makes each citation key a chip and dims the command, braces and brackets', () => {
    expect(decorated(latexState('as in \\citep[e.g.][p. 5]{lovejoy2013, schertzer1985}.'))).toEqual([
      ['\\citep', 'mt-syntax'],
      ['[', 'mt-syntax'],
      [']', 'mt-syntax'],
      ['[', 'mt-syntax'],
      [']', 'mt-syntax'],
      ['{', 'mt-syntax'],
      ['lovejoy2013', 'mt-chip'],
      ['schertzer1985', 'mt-chip'],
      ['}', 'mt-syntax']
    ])
  })

  it('makes keys of every citation and reference command chips', () => {
    const commands = ['cite', 'citet', 'citealp', 'parencite', 'textcite', 'ref', 'eqref', 'label', 'autoref', 'cref', 'Cref', 'pageref']
    const state = latexState(commands.map((name) => `\\${name}{k-${name}}`).join(' '))
    expect(marked(state, 'mt-chip')).toEqual(commands.map((name) => `k-${name}`))
  })

  it('leaves a citation being typed, with no closing brace, without chips', () => {
    const state = latexState('as in \\citep{lovej')
    expect(marked(state, 'mt-chip')).toEqual([])
    expect(marked(state, 'mt-syntax')).toEqual(['\\citep', '{'])
  })

  it('marks comments, but not an escaped percent sign', () => {
    const state = latexState('A 5\\% rise. % check this\n% a whole line')
    expect(marked(state, 'mt-comment')).toEqual(['% check this', '% a whole line'])
  })

  it('dims other commands and braces, and \\\\, and hides the backslash of an escaped character', () => {
    expect(decorated(latexState('a\\footnote{b} \\$5 \\& c\\\\'))).toEqual([
      ['\\footnote', 'mt-syntax'],
      ['{', 'mt-syntax'],
      ['}', 'mt-syntax'],
      ['\\', 'hidden'],
      ['\\', 'hidden'],
      ['\\\\', 'mt-syntax']
    ])
  })

  it('shows \\url and \\verb text as verbatim, with a percent sign inside not a comment', () => {
    const state = latexState('see \\url{https://a.org/x%20y} and \\verb|$a%b|.')
    expect(marked(state, 'mt-mono')).toEqual(['https://a.org/x%20y', '$a%b'])
    expect(marked(state, 'mt-comment')).toEqual([])
    expect(decorated(state).filter(([, what]) => what.startsWith('widget'))).toEqual([])
  })
})

describe('LaTeX layer: inline math', () => {
  const sentence = 'The flux $\\varepsilon$ cascades.'

  it('renders a formula away from the selection as a widget over the whole formula', () => {
    const state = latexState(sentence, 0)
    expect(decorated(state)).toEqual([['$\\varepsilon$', 'widget \\varepsilon']])
    const [spec] = decorations(state, 0, state.doc.length)
    expect(spec.widget).toBeInstanceOf(MathWidget)
    expect(spec.widget.html).toContain('katex')
  })

  it('shows the source when the caret touches the formula, at either end or inside', () => {
    const open = sentence.indexOf('$')
    const close = sentence.lastIndexOf('$') + 1
    for (const caret of [open, open + 3, close]) {
      expect(decorated(latexState(sentence, caret))).toEqual([
        ['$', 'mt-syntax'],
        ['\\varepsilon', 'mt-tex'],
        ['$', 'mt-syntax']
      ])
    }
    expect(decorated(latexState(sentence, close + 1))).toEqual([['$\\varepsilon$', 'widget \\varepsilon']])
  })

  it('shows the source while an end of a selection is in the formula, and keeps it rendered under a selection that passes over it', () => {
    const state = latexState(sentence).update({ selection: { anchor: 2, head: 12 } }).state
    expect(decorated(state).map(([, what]) => what)).toEqual(['mt-syntax', 'mt-tex', 'mt-syntax'])
    expect(decorated(latexState(sentence, [0, sentence.length]))).toEqual([['$\\varepsilon$', 'widget \\varepsilon']])
  })

  it('renders \\(…\\) the same way', () => {
    expect(decorated(latexState('so \\(a^2\\) holds', 0))).toEqual([['\\(a^2\\)', 'widget a^2']])
  })

  it('renders several formulas on a line, and a formula in a heading', () => {
    const state = latexState('\\section{The $\\alpha$ model}\nwith $a$ and $b$.', 0)
    expect(decorated(state).filter(([, what]) => what.startsWith('widget'))).toEqual([
      ['$\\alpha$', 'widget \\alpha'],
      ['$a$', 'widget a'],
      ['$b$', 'widget b']
    ])
    expect(marked(state, 'mt-h1')).toEqual(['The $\\alpha$ model'])
  })

  it("passes the document's \\newcommand and \\DeclareMathOperator definitions to KaTeX", () => {
    const doc = [
      '\\documentclass{article}',
      '\\newcommand{\\R}{\\mathbb{R}}',
      '\\newcommand\\norm[1]{\\left\\|#1\\right\\|}',
      '\\DeclareMathOperator{\\Tr}{Tr}',
      '\\begin{document}',
      '$x \\in \\R$, $\\norm{v}$, $\\Tr A$',
      '\\end{document}'
    ].join('\n')
    const state = latexState(doc, 0)
    const widgets = decorations(state, 0, doc.length).filter((spec) => spec.widget)
    expect(widgets.map((spec) => spec.widget.tex)).toEqual(['x \\in \\R', '\\norm{v}', '\\Tr A'])
    expect(widgets[0].widget.html).toContain('mathbb')
    expect(widgets[2].widget.html).toContain('mop')
  })

  it('leaves a formula KaTeX cannot render as source styled as math, with no error shown', () => {
    expect(decorated(latexState('so $\\undefinedmacro{x}$ and $a^$ hold', 0))).toEqual([
      ['$', 'mt-syntax'],
      ['\\undefinedmacro{x}', 'mt-tex'],
      ['$', 'mt-syntax'],
      ['$', 'mt-syntax'],
      ['a^', 'mt-tex'],
      ['$', 'mt-syntax']
    ])
  })

  it('does not render an empty formula, which would leave nothing to see', () => {
    expect(decorated(latexState('a $ $ b', 0))).toEqual([
      ['$', 'mt-syntax'],
      [' ', 'mt-tex'],
      ['$', 'mt-syntax']
    ])
  })

  it('treats \\$ as a dollar sign, in prose and inside a formula', () => {
    expect(decorated(latexState('costs \\$5, or $x = \\$y$', 0))).toEqual([
      ['\\', 'hidden'],
      ['$x = \\$y$', 'widget x = \\$y']
    ])
  })

  it('shows a formula being typed, still open, as math to the end of the line', () => {
    expect(decorated(latexState('the flux $\\varepsilon is'))).toEqual([
      ['$', 'mt-syntax'],
      ['\\varepsilon is', 'mt-tex']
    ])
  })

  it('shows a formula broken over two lines as source, and a blank line ends an unclosed one', () => {
    const state = latexState('a $x +\ny$ b\n\nc $d\n\ne $f$', 0)
    const result = decorated(state)
    expect(result.slice(0, 4)).toEqual([
      ['$', 'mt-syntax'],
      ['x +', 'mt-tex'],
      ['y', 'mt-tex'],
      ['$', 'mt-syntax']
    ])
    expect(result.at(-1)).toEqual(['$f$', 'widget f'])
  })
})

describe('LaTeX layer: source blocks', () => {
  it('shows every line of an environment as source, \\begin and \\end included', () => {
    const doc = 'Text.\n\\begin{equation}\n  E = mc^2 \\label{eq:e}\n\\end{equation}\nMore text.'
    const state = latexState(doc, 0)
    expect(sourceLines(state)).toEqual([2, 3, 4])
    // Nothing inside is rendered or styled as prose.
    expect(decorated(state).filter(([, what]) => !what.startsWith('line'))).toEqual([])
  })

  it('does the same for align, table, figure, tikzpicture and unknown environments', () => {
    for (const name of ['align', 'align*', 'table', 'figure*', 'tikzpicture', 'myenvironment']) {
      const state = latexState(`a\n\\begin{${name}}\n$x$ \\cite{k}\n\\end{${name}}\nb`, 0)
      expect(sourceLines(state)).toEqual([2, 3, 4])
    }
  })

  it('ends an environment at its own \\end, past nested ones of the same name', () => {
    const doc = '\\begin{figure}\n\\begin{figure}\n\\end{figure}\nstill source\n\\end{figure}\nprose'
    expect(sourceLines(latexState(doc))).toEqual([1, 2, 3, 4, 5])
  })

  it('ignores an \\end in a comment inside an environment, and marks the comment', () => {
    const state = latexState('\\begin{align}\na % \\end{align}\n\\end{align}\nprose')
    expect(sourceLines(state)).toEqual([1, 2, 3])
    expect(marked(state, 'mt-comment')).toEqual(['% \\end{align}'])
  })

  it('shows \\[…\\] and $$…$$ display math as source lines, never rendered', () => {
    const doc = 'a\n\\[\n  x^2\n\\]\nb\n$$\ny\n$$\nc\n\\[ z \\]\nd'
    const state = latexState(doc, 0)
    expect(sourceLines(state)).toEqual([2, 3, 4, 6, 7, 8, 10])
    expect(decorated(state).filter(([, what]) => what.startsWith('widget'))).toEqual([])
  })

  it('shows display math inside a line of prose as styled source, and keeps the line prose', () => {
    const state = latexState('so that \\[ x = 1 \\] holds', 0)
    expect(decorated(state)).toEqual([
      ['\\[', 'mt-syntax'],
      [' x = 1 ', 'mt-tex'],
      ['\\]', 'mt-syntax']
    ])
  })

  it('shows the preamble, \\begin{document} and \\end{document} with what follows as source', () => {
    const doc = '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nHello.\n\\end{document}\nignored'
    expect(sourceLines(latexState(doc))).toEqual([1, 2, 3, 5, 6])
  })

  it('treats a file without \\begin{document} (an \\input chapter) as all body', () => {
    expect(sourceLines(latexState('\\chapter{One}\nText.'))).toEqual([])
  })

  it('does not count a commented-out \\begin{document}', () => {
    expect(sourceLines(latexState('% \\begin{document}\nText.'))).toEqual([])
  })

  it('keeps itemize, enumerate, abstract and quote as prose, with only their markers dimmed', () => {
    const doc = '\\begin{itemize}\n  \\item The \\emph{first}.\n\\end{itemize}\n\\begin{enumerate}[label=(\\alph*)]\n\\item b\n\\end{enumerate}'
    const state = latexState(doc)
    expect(sourceLines(state)).toEqual([])
    expect(marked(state, 'mt-syntax')).toEqual([
      '\\begin{itemize}', '\\item', '\\emph{', '}', '\\end{itemize}',
      '\\begin{enumerate}[label=(\\alph*)]', '\\item', '\\end{enumerate}'
    ])
    expect(marked(state, 'mt-em')).toEqual(['first'])
    for (const name of ['abstract', 'quote', 'theorem', 'proof']) {
      expect(sourceLines(latexState(`\\begin{${name}}\nText.\n\\end{${name}}`))).toEqual([])
    }
  })

  it('shows an equation inside a list as source', () => {
    const doc = '\\begin{itemize}\n\\item a\n\\begin{equation}\nx\n\\end{equation}\n\\end{itemize}'
    expect(sourceLines(latexState(doc))).toEqual([3, 4, 5])
  })

  it('reads a verbatim environment literally: no comments, formulas or environments inside', () => {
    const doc = '\\begin{verbatim}\n% $x$ \\begin{figure}\n\\end{verbatim}\nafter $y$'
    const state = latexState(doc, 0)
    expect(sourceLines(state)).toEqual([1, 2, 3])
    expect(marked(state, 'mt-comment')).toEqual([])
    expect(decorated(state).filter(([, what]) => what.startsWith('widget'))).toEqual([['$y$', 'widget y']])
  })

  it('does not open an environment for \\begin inside an inline formula', () => {
    const state = latexState('$\\begin{pmatrix} a \\end{pmatrix}$ and on')
    expect(sourceLines(state)).toEqual([])
    expect(decorated(state)).toEqual([['$\\begin{pmatrix} a \\end{pmatrix}$', 'widget \\begin{pmatrix} a \\end{pmatrix}']])
  })

  it('keeps prose before an environment that opens mid-line, and shows the line as prose', () => {
    const state = latexState('We write \\emph{this} \\begin{equation}\nx\n\\end{equation} where $x$ is', 0)
    expect(sourceLines(state)).toEqual([2, 3])
    expect(marked(state, 'mt-em')).toEqual(['this'])
    expect(decorated(state).filter(([, what]) => what.startsWith('widget'))).toEqual([['$x$', 'widget x']])
  })
})

describe('LaTeX layer: decorations()', () => {
  it('covers only the lines its range touches', () => {
    const doc = '\\section{A}\nplain\n\\emph{b}\n$c$'
    const state = latexState(doc, 0)
    const third = state.doc.line(3)
    expect(decorated(state, third.from + 2, third.from + 3)).toEqual([
      ['\\emph{', 'mt-syntax'],
      ['\\emph{', 'hidden'],
      ['b', 'mt-em'],
      ['}', 'hidden'],
      ['}', 'mt-syntax']
    ])
  })

  it('is a pure function of the state: the same state gives the same decorations', () => {
    const state = latexState('\\section{A} $x$ \\cite{b} % c', 0)
    expect(decorated(state)).toEqual(decorated(state))
  })

  it('says so when the state lacks the latex() extension', () => {
    expect(() => decorations(EditorState.create({ doc: 'x' }), 0, 1)).toThrow(/latex\(\)/)
  })
})
