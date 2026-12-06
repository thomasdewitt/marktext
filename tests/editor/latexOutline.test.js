import { describe, expect, it } from 'vitest'
import { outline } from '@/editor/languages/latex'

describe('LaTeX outline', () => {
  it('lists \\part to \\subsubsection with 1-based lines, levels from the shallowest used', () => {
    const text = [
      '\\part{One}',
      '\\chapter{Two}',
      '\\section{Three}',
      'Text.',
      '\\subsection{Four}',
      '\\subsubsection{Five}',
      '\\paragraph{Not listed}'
    ].join('\n')
    expect(outline(text)).toEqual([
      { level: 1, title: 'One', line: 1 },
      { level: 2, title: 'Two', line: 2 },
      { level: 3, title: 'Three', line: 3 },
      { level: 4, title: 'Four', line: 5 },
      { level: 5, title: 'Five', line: 6 }
    ])
  })

  it("puts a paper's sections at level 1", () => {
    expect(outline('\\section{A}\n\\subsection{B}')).toEqual([
      { level: 1, title: 'A', line: 1 },
      { level: 2, title: 'B', line: 2 }
    ])
  })

  it('lists starred headings, by their full title rather than the short one', () => {
    expect(outline('\\section*{Acknowledgements}\n\\section[Short]{A much longer title}')).toEqual([
      { level: 1, title: 'Acknowledgements', line: 1 },
      { level: 1, title: 'A much longer title', line: 2 }
    ])
  })

  it("lists copernicus.cls's \\introduction and \\conclusions as sections", () => {
    expect(outline('\\introduction\n\\section{Method}\n\\conclusions')).toEqual([
      { level: 1, title: 'Introduction', line: 1 },
      { level: 1, title: 'Method', line: 2 },
      { level: 1, title: 'Conclusions', line: 3 }
    ])
  })

  it('skips headings in comments, the preamble and environments', () => {
    const text = [
      '\\documentclass{article}',
      '\\renewcommand\\section{\\oldsection}',
      '\\begin{document}',
      '% \\section{Commented out}',
      '\\section{Real} % \\section{also commented}',
      '\\begin{verbatim}',
      '\\section{Verbatim}',
      '\\end{verbatim}',
      '\\end{document}'
    ].join('\n')
    expect(outline(text)).toEqual([{ level: 1, title: 'Real', line: 5 }])
  })

  it('gives titles as plain text: commands unwrapped, labels dropped, math kept', () => {
    expect(outline('\\section{The \\emph{flux} of $\\varepsilon$\\label{sec:flux}}')).toEqual([
      { level: 1, title: 'The flux of $\\varepsilon$', line: 1 }
    ])
  })

  it('returns nothing for a document without headings', () => {
    expect(outline('Just text.\n\nMore.')).toEqual([])
  })

  it('counts lines across \\r\\n line breaks as the editor does', () => {
    expect(outline('a\r\n\\section{B}')).toEqual([{ level: 1, title: 'B', line: 2 }])
  })
})
