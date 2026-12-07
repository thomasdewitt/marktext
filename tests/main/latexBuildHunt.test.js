// Cases found in a review of the LaTeX build (src/main/latex), each run on the
// real latexmk in a scratch folder. Each `it` states what should happen; the
// ones that fail are bugs still open. Skipped on a machine without TeX.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { LatexBuilder } from '../../src/main/latex/build'
import { isSamePathSync } from '../../src/common/filesystem/paths'

const has = (program, ...args) => spawnSync(program, args).status === 0
const hasTex = has('latexmk', '-v') && has('pdflatex', '-version')
const hasEpsTools = hasTex && has('repstopdf', '--version') && has('epstopdf', '--version') && has('gs', '--version')
const hasMemoize = hasTex && spawnSync('kpsewhich', ['memoize.sty'], { encoding: 'utf8' }).stdout.trim() !== ''

const listAll = async (dir) => (await fs.readdir(dir, { recursive: true })).sort()

// A tiny EPS figure: a diagonal line.
const EPS = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 100 100
newpath 10 10 moveto 90 90 lineto stroke
showpage
%%EOF
`

describe.skipIf(!hasTex)('the LaTeX build, cases from a review', () => {
  let work, home, builder
  // A writing folder of its own for each case, holding `files`.
  const folder = async (name, files) => {
    const dir = path.join(work, name)
    for (const [relative, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(dir, relative)), { recursive: true })
      await fs.writeFile(path.join(dir, relative), text)
    }
    return dir
  }

  beforeAll(async () => {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-latex-hunt-'))
    // No latexmkrc of the person running the tests.
    home = path.join(work, 'home')
    await fs.mkdir(home)
    builder = new LatexBuilder({ cache: path.join(work, 'cache'), env: { ...process.env, HOME: home } })
  })
  afterAll(async () => {
    builder.dispose()
    // Whatever a case below left running.
    spawnSync('pkill', ['-KILL', '-f', work])
    await fs.rm(work, { recursive: true, force: true })
  })

  // TeX processes running on files under `dir`. pgrep lists command lines
  // with -a on Linux and -l on macOS (where -a means something else).
  const texRunningIn = (dir) =>
    spawnSync('pgrep', [process.platform === 'darwin' ? '-lf' : '-af', dir], { encoding: 'utf8' })
      .stdout.split('\n')
      .filter((line) => /pdftex|pdflatex/.test(line))
  const waitFor = async (check, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (check()) return true
    }
    return false
  }
  const UTF8 = { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false }
  // A definition that calls itself, as half-typed text can: TeX runs forever.
  const LOOPING = '\\documentclass{article}\n\\def\\again{\\again}\n\\begin{document}\n\\again\n\\end{document}\n'
  const FINE = '\\documentclass{article}\n\\begin{document}\nFixed.\n\\end{document}\n'

  it('stopping the builds (quitting) stops TeX as well as latexmk', async () => {
    const dir = await folder('loop-quit', { 'main.tex': FINE })
    const own = new LatexBuilder({ cache: path.join(work, 'cache-quit'), env: { ...process.env, HOME: home } })
    own.build(path.join(dir, 'main.tex'), [{ pathname: path.join(dir, 'main.tex'), text: LOOPING, options: UTF8 }]).catch(() => {})
    expect(await waitFor(() => texRunningIn(path.join(work, 'cache-quit')).length > 0, 20000)).toBe(true)
    own.dispose()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(texRunningIn(path.join(work, 'cache-quit'))).toEqual([])
  }, 30000)

  it('a build stuck in a TeX loop gives way to the next edit', async () => {
    const dir = await folder('loop-edit', { 'main.tex': FINE })
    const own = new LatexBuilder({ cache: path.join(work, 'cache-edit'), env: { ...process.env, HOME: home } })
    const main = path.join(dir, 'main.tex')
    own.build(main, [{ pathname: main, text: LOOPING, options: UTF8 }]).catch(() => {})
    expect(await waitFor(() => texRunningIn(path.join(work, 'cache-edit')).length > 0, 20000)).toBe(true)
    // The writer fixes the text a moment later. Its build should not wait
    // ten minutes for the stuck one.
    const fixed = own.build(main, [{ pathname: main, text: FINE.replace('Fixed', 'Fixed again'), options: UTF8 }])
    const outcome = await Promise.race([
      fixed.then((result) => (result.errors.length ? 'errors' : 'built')),
      new Promise((resolve) => setTimeout(() => resolve('still waiting after 20 s'), 20000))
    ])
    own.dispose()
    expect(outcome).toBe('built')
  }, 40000)

  it.skipIf(!hasEpsTools)('an EPS figure leaves no converted PDF in the writing folder', async () => {
    const dir = await folder('eps', {
      'main.tex': '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{figs/line}\n\\end{document}\n',
      'figs/line.eps': EPS
    })
    const result = await builder.build(path.join(dir, 'main.tex'))
    expect(result.ok).toBe(true)
    expect(await listAll(dir)).toEqual(['figs', 'figs/line.eps', 'main.pdf', 'main.tex'])
  }, 60000)

  it.skipIf(!hasEpsTools)('a converted EPS figure the writer already had is not deleted', async () => {
    // As an Overleaf download has it: the figure and its conversion side by side.
    const dir = await folder('eps-own', {
      'main.tex': '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{figs/line}\n\\end{document}\n',
      'figs/line.eps': EPS
    })
    const theirs = path.join(dir, 'figs', 'line-eps-converted-to.pdf')
    spawnSync('epstopdf', [path.join(dir, 'figs', 'line.eps'), `--outfile=${theirs}`])
    // Made well before the build, as a file that came with the project would be.
    const past = new Date(Date.now() - 60 * 60 * 1000)
    await fs.utimes(theirs, past, past)
    const result = await builder.build(path.join(dir, 'main.tex'))
    expect(result.ok).toBe(true)
    // pdfTeX converts the figure again and so rewrites the file; it must still be there.
    expect(await listAll(dir)).toEqual(['figs', 'figs/line-eps-converted-to.pdf', 'figs/line.eps', 'main.pdf', 'main.tex'])
  }, 60000)

  it.skipIf(!hasMemoize)('memoize leaves its extern PDFs out of the writing folder', async () => {
    const dir = await folder('memoize', {
      'main.tex': '\\documentclass{article}\n\\usepackage{memoize}\n\\begin{document}\n\\mmz{A memoized box.}\n\\end{document}\n'
    })
    await builder.build(path.join(dir, 'main.tex'))
    // A second run is where memoize uses (and so first extracts) its externs.
    await fs.appendFile(path.join(dir, 'main.tex'), '% again\n')
    await builder.build(path.join(dir, 'main.tex'))
    const left = (await listAll(dir)).filter((name) => !['main.tex', 'main.pdf'].includes(name))
    expect(left).toEqual([])
  }, 120000)

  it('a mistake in the bibliography is placed in the .bib, and the PDF is still written', async () => {
    const dir = await folder('bib', {
      'main.tex': '\\documentclass{article}\n\\begin{document}\nSee \\cite{a}.\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n',
      'refs.bib': '@article{a, author={A. Author}, title={T}, journal={J}, year=2020}\n@article{a, author={B. Author}, title={U}, journal={K}, year=2021}\n'
    })
    const result = await builder.build(path.join(dir, 'main.tex'))
    expect(result.errors).toEqual([
      { file: path.join(dir, 'refs.bib'), line: 2, message: 'BibTeX: Repeated entry', bibliography: true }
    ])
    expect(await listAll(dir)).toEqual(['main.pdf', 'main.tex', 'refs.bib'])
  }, 60000)

  it('a font that cannot be found leaves no missfont.log in the writing folder', async () => {
    const dir = await folder('missfont', {
      'main.tex': '\\documentclass{article}\n\\begin{document}\n\\font\\x=mtnosuchfont10 \\x Hello.\n\\end{document}\n'
    })
    const result = await builder.build(path.join(dir, 'main.tex'))
    expect(result.ok).toBe(false)
    expect(await listAll(dir)).toEqual(['main.tex'])
  }, 120000)

  it('a latexmkrc that does not choose an engine still gives a PDF, or says why not', async () => {
    const dir = await folder('rc', {
      // A project rc that only tunes BibTeX: latexmk's default mode is then DVI.
      latexmkrc: '$bibtex_use = 2;\n',
      'main.tex': '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n'
    })
    const result = await builder.build(path.join(dir, 'main.tex'))
    // Either there is a PDF, or the build is not reported as fine with nothing to show.
    expect(result.pdf !== null || result.ok === false).toBe(true)
  }, 60000)

  it('an error in a file with a non-ASCII name is placed in that file', async () => {
    const dir = await folder('accents', {
      'thèse.tex': '\\documentclass{article}\n\\begin{document}\n\\input{chapitres/première}\n\\end{document}\n',
      'chapitres/première.tex': 'Bonjour.\n\n\\oops\n'
    })
    const result = await builder.build(path.join(dir, 'thèse.tex'))
    expect(result.errors.map(({ file, line }) => ({ file, line }))).toEqual([
      { file: path.join(dir, 'chapitres', 'première.tex'), line: 3 }
    ])
  }, 60000)

  it('an error is placed in the right file when the cache folder has a non-ASCII name', async () => {
    const accented = new LatexBuilder({ cache: path.join(work, 'caché'), env: { ...process.env, HOME: home } })
    const dir = await folder('cache-accent', {
      'main.tex': '\\documentclass{article}\n\\begin{document}\nHello.\n\n\\oops\n\\end{document}\n'
    })
    const result = await accented.build(path.join(dir, 'main.tex'), [
      // Unsaved, so the root is read from the copy in the cache.
      { pathname: path.join(dir, 'main.tex'), text: '\\documentclass{article}\n\\begin{document}\nHello!\n\n\\oops\n\\end{document}\n', options: { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false } }
    ])
    expect(result.errors.map(({ file, line }) => ({ file, line }))).toEqual([{ file: path.join(dir, 'main.tex'), line: 5 }])
  }, 60000)

  // macOS disks ignore case and Unicode form: Finder writes an accented name
  // decomposed, the writer types it composed, and \input{Chapter} finds chapter.tex.
  it.runIf(process.platform === 'darwin')('an error is placed in the open file however its name was typed (macOS)', async () => {
    const dir = await folder('names', {
      'main.tex': '\\documentclass{article}\n\\begin{document}\n\\input{Chapter}\n\\input{' + 'première'.normalize('NFC') + '}\n\\end{document}\n',
      'chapter.tex': 'Hi.\n\n\\oops\n'
    })
    const finder = path.join(dir, 'première.tex'.normalize('NFD'))
    await fs.writeFile(finder, 'Bonjour.\n\n\\oops\n')
    const result = await builder.build(path.join(dir, 'main.tex'))
    expect(result.errors.map(({ line }) => line)).toEqual([3, 3])
    expect(isSamePathSync(result.errors[0].file, path.join(dir, 'chapter.tex'))).toBe(true)
    expect(isSamePathSync(result.errors[1].file, finder)).toBe(true)
  }, 60000)

  it('with latexmk installed but not pdflatex, the error names what is missing', async () => {
    // A PATH with latexmk (and the perl it runs on) and nothing else of TeX.
    const bin = path.join(work, 'bin-no-engine')
    await fs.mkdir(bin)
    for (const program of ['latexmk', 'perl']) {
      const where = spawnSync('which', [program], { encoding: 'utf8' }).stdout.trim()
      await fs.symlink(where, path.join(bin, program))
    }
    // As on Linux: on macOS the builder adds TeX's usual homes to PATH, which would find pdflatex.
    const partial = new LatexBuilder({ cache: path.join(work, 'cache-no-engine'), env: { PATH: bin, HOME: home }, platform: 'linux' })
    const dir = await folder('no-engine', { 'main.tex': '\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n' })
    const result = await partial.build(path.join(dir, 'main.tex'))
    expect(result.ok).toBe(false)
    expect(result.errors.map((error) => error.message).join(' ')).toMatch(/pdflatex/)
  }, 60000)

  it('builds a document whose folder and name have spaces', async () => {
    const dir = await folder('my paper', {
      'final draft.tex': '\\documentclass{article}\n\\begin{document}\n\\input{"part one"}\n\\end{document}\n',
      'part one.tex': 'Hello.\n'
    })
    const result = await builder.build(path.join(dir, 'final draft.tex'))
    expect(result.errors).toEqual([])
    expect(await listAll(dir)).toEqual(['final draft.pdf', 'final draft.tex', 'part one.tex'])
  }, 60000)
})
