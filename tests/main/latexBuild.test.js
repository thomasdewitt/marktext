// Runs the real latexmk on a small document with a bibliography. Skipped
// (and shown as skipped) on a machine without TeX.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { LatexBuilder } from '../../src/main/latex/build'
import { parseLog } from '../../src/main/latex/log'

const hasTex = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('pdflatex', ['-version']).status === 0

const MAIN = `\\documentclass{article}
\\begin{document}
\\section{One}
Clouds have edges \\cite{dewitt2024}.
\\input{sections/two}
\\bibliographystyle{plain}
\\bibliography{sources}
\\end{document}
`
const TWO = 'A second paragraph, in its own file.\n'
const BIB = '@article{dewitt2024, author={DeWitt, T.}, title={Cloud sizes}, journal={ACP}, year={2024}}\n'

const listAll = async (dir) => (await fs.readdir(dir, { recursive: true })).sort()

describe('parseLog', () => {
  it('reads file-line errors and warnings with their lines', () => {
    const log = [
      './sections/two.tex:3: Undefined control sequence.',
      'l.3 \\oops',
      "LaTeX Warning: Citation `nobody' on page 1 undefined on input line 4.",
      'Package natbib Warning: There were undefined citations.',
      'Overfull \\hbox (3.0pt too wide) in paragraph at lines 4--5'
    ].join('\n')
    expect(parseLog(log, '/p')).toEqual({
      errors: [{ file: '/p/sections/two.tex', line: 3, message: 'Undefined control sequence.' }],
      warnings: [
        { line: 4, message: "Citation `nobody' on page 1 undefined" },
        { line: null, message: 'There were undefined citations' }
      ]
    })
  })

  it('reads an error that names no file', () => {
    const log = '! Emergency stop.\n<*> main.tex\n\nl.12 \\end\n'
    expect(parseLog(log, '/p').errors).toEqual([{ file: null, line: 12, message: 'Emergency stop.' }])
  })
})

describe.skipIf(!hasTex)('LatexBuilder, with the real latexmk', () => {
  let work, source, cache, builder
  beforeAll(async () => {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-latex-build-'))
    source = path.join(work, 'paper')
    cache = path.join(work, 'cache')
    await fs.mkdir(path.join(source, 'sections'), { recursive: true })
    await fs.writeFile(path.join(source, 'main.tex'), MAIN)
    await fs.writeFile(path.join(source, 'sections', 'two.tex'), TWO)
    await fs.writeFile(path.join(source, 'sources.bib'), BIB)
    builder = new LatexBuilder({ cache })
  })
  afterAll(async () => {
    builder.dispose()
    await fs.rm(work, { recursive: true, force: true })
  })

  it('adds the PDF to the writing folder and nothing else', async () => {
    const before = await listAll(source)
    const result = await builder.build(path.join(source, 'main.tex'))

    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.productUpdated).toBe(true)
    expect(await listAll(source)).toEqual([...before, 'main.pdf'].sort())

    // The citation was resolved, so bibtex ran with its files in the build folder.
    const built = await fs.readdir(result.buildDir)
    expect(built).toEqual(expect.arrayContaining(['main.aux', 'main.bbl', 'main.log', 'main.pdf', 'main.synctex.gz']))
    expect(result.warnings.filter((warning) => /undefined/i.test(warning.message))).toEqual([])
  }, 60000)

  it('compiles the document a section file belongs to', async () => {
    const result = await builder.build(path.join(source, 'sections', 'two.tex'))
    expect(result.root).toBe(path.join(source, 'main.tex'))
    expect(result.ok).toBe(true)
    // Nothing changed since the last build, so the PDF was left alone.
    expect(result.productUpdated).toBe(false)
  }, 60000)

  it('keeps the last good PDF when a build has errors, and says where they are', async () => {
    const product = path.join(source, 'main.pdf')
    const good = await fs.readFile(product)
    await fs.writeFile(path.join(source, 'sections', 'two.tex'), 'A second paragraph.\n\n\\oops\n')

    const result = await builder.build(path.join(source, 'main.tex'))

    expect(result.ok).toBe(false)
    expect(result.errors[0]).toMatchObject({
      file: path.join(source, 'sections', 'two.tex'),
      line: 3,
      message: 'Undefined control sequence.'
    })
    expect(result.productUpdated).toBe(false)
    expect((await fs.readFile(product)).equals(good)).toBe(true)
    expect(result.pdf).toBe(path.join(result.buildDir, 'main.pdf'))
    expect(await listAll(source)).not.toContain('main.log')

    await fs.writeFile(path.join(source, 'sections', 'two.tex'), TWO)
  }, 60000)

  it('runs one build after the running one, however many are asked for', async () => {
    await fs.writeFile(path.join(source, 'sections', 'two.tex'), 'Changed once more.\n')
    const main = path.join(source, 'main.tex')
    const run = vi.spyOn(builder, 'run')
    const first = builder.build(main)
    await new Promise((resolve) => setTimeout(resolve, 50)) // let the first one start
    const second = builder.build(main)
    const third = builder.build(main)
    const results = await Promise.all([first, second, third])
    expect(results.every((result) => result.ok)).toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
    expect(results[2]).toBe(results[1])
    run.mockRestore()
  }, 60000)

  it('reports a file that belongs to no document', async () => {
    const orphan = path.join(source, 'sections', 'orphan.tex')
    await fs.writeFile(orphan, 'Nobody inputs this.\n')
    await expect(builder.build(orphan)).rejects.toMatchObject({ code: 'NO_ROOT' })
    await fs.rm(orphan)
  })

  it('reports a missing latexmk', async () => {
    const broken = new LatexBuilder({ cache, latexmk: 'latexmk-that-is-not-installed' })
    await expect(broken.build(path.join(source, 'main.tex'))).rejects.toMatchObject({ code: 'NO_LATEXMK' })
  })
})
