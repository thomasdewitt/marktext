// Runs the real latexmk on a small document with a bibliography. Skipped
// (and shown as skipped) on a machine without TeX.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { LatexBuilder } from '../../src/main/latex/build'
import { parseLog } from '../../src/main/latex/log'
import { builtTextOf, withRealInputs } from '../../src/main/latex/shown'
import { copyPathOf, realPathOf, writeSourceCopy } from '../../src/main/latex/sourceCopy'

const hasTex =
  spawnSync('latexmk', ['-v']).status === 0 &&
  spawnSync('pdflatex', ['-version']).status === 0 &&
  spawnSync('pdftotext', ['-v']).status === 0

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

// The words of a PDF, read with poppler's pdftotext (part of every TeX install this runs on).
const pdfText = (pdf) => spawnSync('pdftotext', [pdf, '-'], { encoding: 'utf8' }).stdout.replace(/\s+/g, ' ')

// The options a tab carries for saving its text.
const UTF8 = { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false }
const unsavedFile = (pathname, text) => ({ pathname, text, options: UTF8 })

describe('the source copy', () => {
  let work, root, buildDir
  beforeAll(async () => {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-latex-copy-'))
    root = path.join(work, 'paper', 'main.tex')
    buildDir = path.join(work, 'build')
    await fs.mkdir(path.join(work, 'paper', 'sections'), { recursive: true })
    await fs.writeFile(root, 'root on disk\n')
    await fs.writeFile(path.join(work, 'paper', 'sections', 'two.tex'), 'two on disk\n')
    await fs.writeFile(path.join(work, 'paper', 'refs.bib'), '@article{a,}\n')
  })
  afterAll(() => fs.rm(work, { recursive: true, force: true }))

  it('places a file of the document as in its folder, and names it back', () => {
    const two = path.join(work, 'paper', 'sections', 'two.tex')
    const copy = path.join(buildDir, 'source', 'sections', 'two.tex')
    expect(copyPathOf(two, root, buildDir)).toBe(copy)
    expect(realPathOf(copy, root, buildDir)).toBe(two)
    expect(realPathOf(path.join(buildDir, 'main.bbl'), root, buildDir)).toBe(path.join(buildDir, 'main.bbl'))
  })

  it('does not cover a .bib or a file outside the document folder', () => {
    expect(copyPathOf(path.join(work, 'paper', 'refs.bib'), root, buildDir)).toBe(null)
    expect(copyPathOf(path.join(work, 'shared', 'macros.tex'), root, buildDir)).toBe(null)
  })

  it('holds the root from disk when nothing is unsaved', async () => {
    const copy = await writeSourceCopy({ root, buildDir, unsaved: [] })
    expect(copy).toEqual({ dir: path.join(buildDir, 'source'), root: path.join(buildDir, 'source', 'main.tex'), saved: true, regrouped: true })
    expect(await listAll(copy.dir)).toEqual(['main.tex'])
    expect(await fs.readFile(copy.root, 'utf8')).toBe('root on disk\n')
  })

  it('a change of the same length, made at once, still moves the copy to another second', async () => {
    // What an older latexmk goes by: size, and time in whole seconds.
    const own = path.join(work, 'build-same-length')
    const two = path.join(work, 'paper', 'sections', 'two.tex')
    const copy = path.join(own, 'source', 'sections', 'two.tex')
    const second = async () => Math.floor((await fs.stat(copy)).mtimeMs / 1000)
    const seen = []
    for (const text of ['First.\n', 'Third.\n', 'Fifth.\n', 'Sixth.\n']) {
      await writeSourceCopy({ root, buildDir: own, unsaved: [unsavedFile(two, text)] })
      seen.push(await second())
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1])
  })

  it('holds the unsaved text of the root and of an included file', async () => {
    const two = path.join(work, 'paper', 'sections', 'two.tex')
    const copy = await writeSourceCopy({
      root,
      buildDir,
      unsaved: [unsavedFile(root, 'root, edited\n'), unsavedFile(two, 'two, edited\n')]
    })
    // The root's copy was there; the included file's is new.
    expect(copy).toMatchObject({ saved: false, regrouped: true })
    expect(await fs.readFile(copy.root, 'utf8')).toBe('root, edited\n')
    expect(await fs.readFile(path.join(copy.dir, 'sections', 'two.tex'), 'utf8')).toBe('two, edited\n')
    // The document's own files are as they were.
    expect(await fs.readFile(root, 'utf8')).toBe('root on disk\n')
    expect(await fs.readFile(two, 'utf8')).toBe('two on disk\n')
  })

  it('drops a copy once its file is saved, and counts text equal to the disk as saved', async () => {
    const two = path.join(work, 'paper', 'sections', 'two.tex')
    const copy = await writeSourceCopy({ root, buildDir, unsaved: [unsavedFile(two, 'two on disk\n')] })
    expect(copy).toMatchObject({ saved: true, regrouped: true })
    expect(await listAll(copy.dir)).toEqual(['main.tex', 'sections'])
    expect(await fs.readFile(copy.root, 'utf8')).toBe('root on disk\n')
  })

  it('writes the bytes a save would: line endings and encoding', async () => {
    const options = { encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'crlf', adjustLineEndingOnSave: true }
    const copy = await writeSourceCopy({ root, buildDir, unsaved: [{ pathname: root, text: 'café\nline\n', options }] })
    expect((await fs.readFile(copy.root)).equals(Buffer.from('café\r\nline\r\n', 'utf8'))).toBe(true)
  })

  it('leaves a copy that is already right untouched', async () => {
    const unsaved = [unsavedFile(root, 'the same text\n')]
    const copy = await writeSourceCopy({ root, buildDir, unsaved })
    const before = (await fs.stat(copy.root)).mtimeMs
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await writeSourceCopy({ root, buildDir, unsaved })).regrouped).toBe(false)
    expect((await fs.stat(copy.root)).mtimeMs).toBe(before)
  })

  it('names the document’s own files in SyncTeX data', () => {
    const text = [
      'SyncTeX Version:1',
      `Input:1:${path.join(buildDir, 'source', 'main.tex')}`,
      `Input:2:${path.join(buildDir, 'source', 'sections', 'two.tex')}`,
      `Input:3:${path.join(work, 'paper', '.', 'figure.tex')}`,
      `Input:4:${path.join(buildDir, 'main.bbl')}`
    ].join('\n')
    expect(withRealInputs(text, root, buildDir).split('\n').slice(1)).toEqual([
      `Input:1:${root}`,
      `Input:2:${path.join(work, 'paper', 'sections', 'two.tex')}`,
      `Input:3:${path.join(work, 'paper', 'figure.tex')}`,
      `Input:4:${path.join(buildDir, 'main.bbl')}`
    ])
  })
})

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
    // A build of the saved text is shown, errors and all.
    expect(result.shown).toBe(true)
    expect(result.pdf).toBe(path.join(result.buildDir, 'shown', 'main.pdf'))
    expect(await listAll(source)).not.toContain('main.log')

    await fs.writeFile(path.join(source, 'sections', 'two.tex'), TWO)
  }, 60000)

  it('gets past an .aux that an earlier run left broken', async () => {
    const main = path.join(source, 'main.tex')
    const good = await builder.build(main)
    expect(good.ok).toBe(true)
    // What a half-typed \label{ at the end of a line once wrote: TeX loops on
    // it while reading the .aux, before it can write a new one.
    const aux = path.join(good.buildDir, 'main.aux')
    await fs.appendFile(aux, '\\newlabel{\\end  }{{1}{1}}\n')
    await fs.writeFile(main, MAIN.replace('Clouds have edges', 'Clouds have ragged edges'))

    const result = await builder.build(main)

    expect(result.errors).toEqual([])
    expect(result).toMatchObject({ ok: true, saved: true, productUpdated: true })
    expect(pdfText(result.product)).toContain('Clouds have ragged edges')
    expect(await fs.readFile(aux, 'utf8')).not.toContain('\\newlabel{\\end')

    await fs.writeFile(main, MAIN)
    expect(await builder.build(main)).toMatchObject({ ok: true })
  }, 60000)

  it('compiles unsaved text without touching the document’s files', async () => {
    const main = path.join(source, 'main.tex')
    const two = path.join(source, 'sections', 'two.tex')
    const product = path.join(source, 'main.pdf')
    const saved = await builder.build(main)
    const productBefore = await fs.readFile(product)
    const folderBefore = await listAll(source)

    const result = await builder.build(main, [
      unsavedFile(main, MAIN.replace('Clouds have edges', 'Clouds have fractal edges')),
      unsavedFile(two, 'A paragraph nobody has saved.\n')
    ])

    expect(result).toMatchObject({ ok: true, saved: false, shown: true, productUpdated: false })
    expect(result.pdfChangedAt).toBeGreaterThan(saved.pdfChangedAt)
    // The writing folder is as it was: same files, same text, same PDF.
    expect(await listAll(source)).toEqual(folderBefore)
    expect(await fs.readFile(main, 'utf8')).toBe(MAIN)
    expect(await fs.readFile(two, 'utf8')).toBe(TWO)
    expect((await fs.readFile(product)).equals(productBefore)).toBe(true)

    // The PDF on show was made from the unsaved text, and its SyncTeX data
    // names the document's own files, not the copies TeX read.
    const synctex = zlib.gunzipSync(await fs.readFile(result.pdf.replace(/\.pdf$/, '.synctex.gz'))).toString('utf8')
    expect(synctex).toContain(`Input:1:${main}`)
    expect(synctex).toMatch(new RegExp(`^Input:\\d+:${two}$`, 'm'))
    expect(synctex).not.toContain(path.join(result.buildDir, 'source'))
    expect(await builtTextOf(result.pdf, two)).toBe('A paragraph nobody has saved.\n')
    expect(pdfText(result.pdf)).toMatch(/Clouds have fractal edges[\s\S]*A paragraph nobody has saved\./)
    expect(await builtTextOf(result.pdf, main)).toContain('fractal edges')
    expect(await builtTextOf(result.pdf, path.join(source, 'sources.bib'))).toBe(BIB)

    // Saved again: the build of what is on disk is the one beside the .tex.
    const back = await builder.build(main)
    expect(back).toMatchObject({ ok: true, saved: true, shown: true })
    expect(await builtTextOf(back.pdf, two)).toBe(TWO)
    expect(pdfText(back.pdf)).toMatch(/Clouds have edges[\s\S]*A second paragraph, in its own file\./)
  }, 60000)

  it('keeps the page on show while unsaved text has a new error, and shows it once saved', async () => {
    const main = path.join(source, 'main.tex')
    const two = path.join(source, 'sections', 'two.tex')
    const good = await builder.build(main)
    expect(good.ok).toBe(true)

    // Half a command, typed a moment ago.
    const typing = await builder.build(main, [unsavedFile(two, 'A paragraph.\n\n\\oops\n')])
    expect(typing).toMatchObject({ ok: false, saved: false, shown: false })
    expect(typing.errors[0]).toMatchObject({ file: two, line: 3, message: 'Undefined control sequence.' })
    expect(typing.pdf).toBe(good.pdf)
    expect(typing.pdfChangedAt).toBe(good.pdfChangedAt)
    expect(await builtTextOf(typing.pdf, two)).toBe(TWO)

    // The command finished: shown again.
    const fixed = await builder.build(main, [unsavedFile(two, 'A paragraph, and more.\n')])
    expect(fixed).toMatchObject({ ok: true, shown: true })
    expect(fixed.pdfChangedAt).toBeGreaterThan(good.pdfChangedAt)

    // An error that is saved is shown: it is the document now.
    await fs.writeFile(two, 'A paragraph.\n\n\\oops\n')
    const savedWithError = await builder.build(main)
    expect(savedWithError).toMatchObject({ ok: false, saved: true, shown: true, productUpdated: false })
    // And with that error on show, typing on does not hold the page back.
    const typingOn = await builder.build(main, [unsavedFile(two, 'A paragraph, longer.\n\n\\oops\n')])
    expect(typingOn).toMatchObject({ ok: false, shown: true })

    await fs.writeFile(two, TWO)
    expect(await builder.build(main)).toMatchObject({ ok: true, shown: true })
  }, 60000)

  it('compiles the text the last of several requests gave', async () => {
    const main = path.join(source, 'main.tex')
    const two = path.join(source, 'sections', 'two.tex')
    const first = builder.build(main, [unsavedFile(two, 'First.\n')])
    await new Promise((resolve) => setTimeout(resolve, 50))
    builder.build(main, [unsavedFile(two, 'Second.\n')])
    const last = builder.build(main, [unsavedFile(two, 'Third.\n')])
    await first
    const result = await last
    expect(await builtTextOf(result.pdf, two)).toBe('Third.\n')
    expect(pdfText(result.pdf)).toContain('Third.')
    await builder.build(main)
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
