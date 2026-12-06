// The SyncTeX reader (src/main/latex/synctex.js): parsing, the two lookups,
// the reference list's way to the .bib, and, on a machine with TeX, the
// whole sync on a small real document, graded by the accuracy harness.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { bblKeyAt, bibEntryLine, bibFiles, lookupLine, lookupPoint, parseSynctex, pdfToSource, readSynctex, sourceToPdf } from '../../src/main/latex/synctex'

// Scaled points to PDF points.
const bp = (sp) => (sp * 72) / 72.27 / 65536

// A page with three printed lines in main.tex and one in the .bbl:
// box 0 holds a kern (line 3), glue and a current point (line 4) and math (line 5);
// box 1 a void box (an image, line 7); box 2 is the reference list's;
// box 3 is an empty box credited to line 8 (as hyperref leaves them).
const fixture = (main, bbl) =>
  [
    'SyncTeX Version:1',
    `Input:1:${main}`,
    `Input:2:${bbl}`,
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'X Offset:0',
    'Y Offset:0',
    'Content:',
    '!100',
    '{1',
    '[1,1:0,0:39158000,51000000,0',
    '(1,3:4736287,4736287:30000000,655360,131072',
    'k1,3:6000000,4736287:200000',
    'g1,4:12000000,4736287',
    'x1,4:20000000,4736287',
    '$1,5:25000000,4736287',
    ')',
    '(1,6:4736287,6000000:30000000,655360,131072',
    'h1,7:5000000,6000000:1000000,655360,0',
    ')',
    '(2,7:4736287,8000000:30000000,655360,131072',
    'k2,8:10000000,8000000:200000',
    ')',
    '(1,8:0,9000000:0,0,0',
    ')',
    ']',
    '}1',
    'Postamble:',
    ''
  ].join('\n')

describe('parseSynctex', () => {
  const { inputs, pages } = parseSynctex(fixture('/doc/./main.tex', '/build/main.bbl'))

  it('reads the inputs and every page’s boxes and nodes, in PDF points from the top left', () => {
    expect(inputs.get(1)).toBe('/doc/./main.tex')
    expect(inputs.get(2)).toBe('/build/main.bbl')
    expect(pages[1].boxes).toHaveLength(4)
    const [line] = pages[1].boxes
    expect(line.left).toBeCloseTo(72, 3)
    expect(line.baseline).toBeCloseTo(72, 3)
    expect(line.top).toBeCloseTo(72 - bp(655360))
    expect(line.height).toBeCloseTo(bp(655360 + 131072))
    expect(line.width).toBeCloseTo(bp(30000000))
    expect(pages[1].nodes.map((n) => [n.type, n.line, n.box])).toEqual([
      ['k', 3, 0],
      ['g', 4, 0],
      ['x', 4, 0],
      ['$', 5, 0],
      ['h', 7, 1],
      ['k', 8, 2]
    ])
  })

  it('applies the magnification and unit', () => {
    const text = fixture('/a.tex', '/a.bbl').replace('Magnification:1000', 'Magnification:2000')
    expect(parseSynctex(text).pages[1].boxes[0].left).toBeCloseTo(144, 2)
  })
})

describe('lookupPoint', () => {
  const { pages } = parseSynctex(fixture('/doc/main.tex', '/build/main.bbl'))
  const page = pages[1]

  it('answers with the nearest node to the left inside the printed line', () => {
    expect(lookupPoint(page, bp(7000000), 70)).toEqual({ tag: 1, line: 3 })
    expect(lookupPoint(page, bp(13000000), 70)).toEqual({ tag: 1, line: 4 })
    expect(lookupPoint(page, bp(26000000), 70)).toEqual({ tag: 1, line: 5 })
  })

  it('answers with the nearest node to the right when none is to the left', () => {
    expect(lookupPoint(page, 73, 70)).toEqual({ tag: 1, line: 3 })
  })

  it('lets an image answer for itself', () => {
    expect(lookupPoint(page, bp(5500000), bp(6000000) - 2)).toEqual({ tag: 1, line: 7 })
  })

  it('answers with the nearest record outside every box, and null for an empty page', () => {
    expect(lookupPoint(page, 600, 600)).not.toBeNull()
    expect(lookupPoint({ boxes: [], nodes: [] }, 0, 0)).toBeNull()
    expect(lookupPoint(undefined, 0, 0)).toBeNull()
  })
})

describe('lookupLine', () => {
  const { pages } = parseSynctex(fixture('/doc/main.tex', '/build/main.bbl'))

  it('gives the printed lines a source line went into', () => {
    const boxes = lookupLine(pages, 1, 4)
    expect(boxes).toHaveLength(1)
    expect(boxes[0]).toMatchObject({ page: 1 })
    expect(boxes[0].x).toBeCloseTo(72, 3)
    expect(boxes[0].y).toBeCloseTo(72 - bp(655360))
  })

  it('uses the next line that printed something for a line that printed nothing', () => {
    expect(lookupLine(pages, 1, 2)).toEqual(lookupLine(pages, 1, 3))
    expect(lookupLine(pages, 1, 6)[0].y).toBeCloseTo(bp(6000000) - bp(655360))
  })

  it('ignores empty boxes, falling back to the line before', () => {
    // Line 8's only record is an empty box: line 7 answers.
    expect(lookupLine(pages, 1, 8)).toEqual(lookupLine(pages, 1, 7))
  })

  it('gives nothing for a file that printed nothing', () => {
    expect(lookupLine(pages, 9, 1)).toEqual([])
  })
})

describe('the reference list', () => {
  const BBL = [
    '\\begin{thebibliography}{2}', // 1
    '', // 2
    '\\bibitem[{Garrett(2018)}]{garrett2018}', // 3
    'Garrett, T.: Cloud sizes, 2018.', // 4
    '', // 5
    '\\bibitem[{DeWitt et~al.(2024)DeWitt, Garrett, and Rees}]{dewitt2024}', // 6
    'DeWitt, T. D., Garrett, T. J., and Rees, K. N.:', // 7
    'Cloud edges, ACP, 2024.', // 8
    '', // 9
    '\\end{thebibliography}' // 10
  ].join('\n')
  const BIB = '@book{garrett2018,\n  title = {Cloud sizes}\n}\n\n@Article { dewitt2024 ,\n  title = {Cloud edges}\n}\n'

  it('finds the key of the entry a .bbl line is in', () => {
    expect(bblKeyAt(BBL, 4)).toBe('garrett2018')
    expect(bblKeyAt(BBL, 8)).toBe('dewitt2024')
    expect(bblKeyAt(BBL, 6)).toBe('dewitt2024')
    expect(bblKeyAt(BBL, 1)).toBeNull()
    const biblatex = '\\entry{lovejoy2013}{book}{}\n  \\name{author}{1}{}{}\n\\endentry\n\\entry{rees2024}{article}{}\n\\endentry\n'
    expect(bblKeyAt(biblatex, 2)).toBe('lovejoy2013')
    expect(bblKeyAt(biblatex, 4)).toBe('rees2024')
  })

  it('finds where an entry opens in a .bib', () => {
    expect(bibEntryLine(BIB, 'garrett2018')).toBe(1)
    expect(bibEntryLine(BIB, 'dewitt2024')).toBe(5)
    expect(bibEntryLine(BIB, 'nobody')).toBe(0)
  })

  describe('in a build folder', () => {
    let dir
    beforeAll(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-synctex-'))
      await fs.mkdir(path.join(dir, 'doc'))
      await fs.mkdir(path.join(dir, 'build'))
      await fs.writeFile(path.join(dir, 'doc/main.tex'), '\\documentclass{article}\n')
      await fs.writeFile(path.join(dir, 'doc/refs.bib'), BIB)
      await fs.writeFile(path.join(dir, 'build/main.pdf'), '')
      await fs.writeFile(path.join(dir, 'build/main.aux'), '\\bibstyle{plain}\n\\bibdata{refs,missing}\n')
      await fs.writeFile(path.join(dir, 'build/main.bbl'), BBL)
      const text = fixture(path.join(dir, 'doc/./main.tex'), path.join(dir, 'build/main.bbl'))
      await fs.writeFile(path.join(dir, 'build/main.synctex.gz'), zlib.gzipSync(text))
    })
    afterAll(() => fs.rm(dir, { recursive: true, force: true }))

    it('lists the .bib files the .aux names, found beside the document', async () => {
      expect(await bibFiles(path.join(dir, 'build/main.pdf'), path.join(dir, 'doc'))).toEqual([path.join(dir, 'doc/refs.bib')])
    })

    it('sends a click in the reference list to the entry in the .bib', async () => {
      const pdf = path.join(dir, 'build/main.pdf')
      expect(await pdfToSource(pdf, { page: 1, x: bp(11000000), y: bp(8000000) - 2 })).toEqual({ file: path.join(dir, 'doc/refs.bib'), line: 5 })
      // Text of the document itself is unchanged.
      expect(await pdfToSource(pdf, { page: 1, x: bp(13000000), y: 70 })).toEqual({ file: path.join(dir, 'doc/main.tex'), line: 4 })
    })

    it('finds a source line’s boxes by the file’s path', async () => {
      const pdf = path.join(dir, 'build/main.pdf')
      const boxes = await sourceToPdf(pdf, { file: path.join(dir, 'doc/main.tex'), line: 4 })
      expect(boxes).toHaveLength(1)
      expect(await sourceToPdf(pdf, { file: path.join(dir, 'doc/other.tex'), line: 4 })).toEqual([])
    })

    it('reads the file once per build', async () => {
      const pdf = path.join(dir, 'build/main.pdf')
      const first = await readSynctex(pdf)
      expect(await readSynctex(pdf)).toBe(first)
      const text = fixture(path.join(dir, 'doc/./main.tex'), path.join(dir, 'build/main.bbl')).replace('Unit:1', 'Unit:1\n')
      await fs.writeFile(path.join(dir, 'build/main.synctex.gz'), zlib.gzipSync(text))
      expect(await readSynctex(pdf)).not.toBe(first)
    })
  })
})

describe('a PDF without SyncTeX', () => {
  it('has no places to give', async () => {
    const pdf = path.join(os.tmpdir(), 'mt-no-such-dir', 'paper.pdf')
    await expect(readSynctex(pdf)).rejects.toMatchObject({ code: 'NO_SYNCTEX' })
    expect(await pdfToSource(pdf, { page: 1, x: 0, y: 0 })).toBeNull()
    expect(await sourceToPdf(pdf, { file: '/a.tex', line: 1 })).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The whole sync on a real document

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const DOCUMENT = String.raw`\documentclass{article}
\usepackage{amsmath}
\usepackage{natbib}
\title{Scale invariance in a small test}
\author{A. Writer}
\begin{document}
\maketitle

\section{Introduction}\label{sec:intro}
Clouds are scale invariant over many decades of scale, from the size of a single
cumulus to systems thousands of kilometres across \citep{garrett2018}. Their
perimeters and areas follow power laws whose exponents have been measured from
satellites for decades \citep{dewitt2024, garrett2018}, and the same holds for
their sizes.\footnote{Sizes here are equivalent diameters.} Section~\ref{sec:model}
describes a model with this property.

\section{A model}\label{sec:model}
A field $f$ is scale invariant when its fluctuations over a distance $r$ grow as
\begin{equation}
  \Delta f(r) \sim r^{H},
  \label{eq:h}
\end{equation}
with $0 < H < 1$ for a rough field. Equation~\eqref{eq:h} holds over the range
where no other length enters, and a cascade of multiplicative factors gives
fields whose moments scale with exponents that depend on the moment's order.
The model draws one such field for every realization and measures its exponent
from the scatter over realizations, not from a regression slope.

\bibliographystyle{plainnat}
\bibliography{refs}
\end{document}
`
const REFS = `@article{garrett2018,
  author = {Garrett, Timothy J. and Glenn, Ian B. and Krueger, Steven K.},
  title = {Thermodynamic constraints on the size distributions of tropical clouds},
  journal = {Journal of Geophysical Research},
  year = {2018}
}

@article{dewitt2024,
  author = {DeWitt, Thomas D. and Garrett, Timothy J. and Rees, Karlie N.},
  title = {Climatologically invariant scale invariance seen in distributions of cloud horizontal sizes},
  journal = {Atmospheric Chemistry and Physics},
  year = {2024}
}
`

describe.skipIf(!hasTex)('sync on a small document', () => {
  let dir
  let graded
  beforeAll(async () => {
    const { LatexBuilder } = await import('../../src/main/latex/build')
    const { gradeDocument } = await import('./accuracy/harness')
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-sync-doc-'))
    await fs.writeFile(path.join(dir, 'paper.tex'), DOCUMENT)
    await fs.writeFile(path.join(dir, 'refs.bib'), REFS)
    const built = await new LatexBuilder({ cache: path.join(dir, '.cache') }).build(path.join(dir, 'paper.tex'))
    if (!built.pdf) throw new Error(`no PDF: ${JSON.stringify(built.errors)}`)
    graded = await gradeDocument({ pdf: built.pdf, root: dir, samples: 200, seed: 1, reach: 15 })
  }, 120000)
  afterAll(() => dir && fs.rm(dir, { recursive: true, force: true }))

  it('puts a click in the text between the two characters clicked', () => {
    const body = graded.results.get('body')
    expect(body.total).toBeGreaterThan(100)
    expect(body.word / body.total).toBeGreaterThanOrEqual(0.99)
    expect(body.char / body.total).toBeGreaterThanOrEqual(0.98)
  })

  it('puts a click on a citation on its key, and in the reference list on the .bib entry', () => {
    const citation = graded.results.get('citation')
    expect(citation.word).toBe(citation.total)
    expect(graded.bib.total).toBeGreaterThan(10)
    expect(graded.bib.entry).toBe(graded.bib.total)
  })

  it('reveals a source position at the word and character on the page', () => {
    expect(graded.forward.word / graded.forward.total).toBeGreaterThanOrEqual(0.99)
    expect(graded.forward.char / graded.forward.total).toBeGreaterThanOrEqual(0.98)
  })

  it('answers a click well under 100 ms', () => {
    expect(graded.clickMs).toBeLessThan(50)
    expect(graded.forwardMs).toBeLessThan(50)
  })
})
