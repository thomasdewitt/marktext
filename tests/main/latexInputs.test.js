import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InputWatch, inputsFromRecord } from '../../src/main/latex/inputs'

vi.mock('../../src/main/filesystem/markdown', () => ({ encodeDocument: (text) => Buffer.from(text) }))

const RECORD = `# Fdb version 4
["bibtex main"] 1797952299.8 "/cache/main-1/main.aux" "/cache/main-1/main.bbl" "main" 1797952299.9 0
  "./refs.bib" 1797952299.55208 50 b8462cd066f422f21f520f67386f5b31 ""
  "/usr/share/texlive/texmf-dist/bibtex/bst/base/plain.bst" 1292289607 20613 bd3fbe ""
["pdflatex"] 1797952299.81711 "/cache/main-1/source/main.tex" "/cache/main-1/main.pdf" "main" 1797952299.90144 2
  "/cache/main-1/main.aux" 1797952299.89431 8 a94a2480 "pdflatex"
  "/cache/main-1/source/main.tex" 1797952299.55208 234 b8462cd0 ""
  "/cache/main-1/source/sections/open.tex" 1797952299.55208 234 b8462cd0 ""
  "figs/a.pdf" 1797952299.68145 9080 5fbd1295 ""
  "figs/drawn.pdf" 1797952299.68145 9080 5fbd1295 "cusdep gp pdf figs/drawn"
  "figs/old-eps-converted-to.pdf" 1797952299.68145 9080 5fbd1295 ""
  "figs/missing" 0 -1 0 ""
  "sections/one two.tex" 1797952299.55208 6 09f7e02f ""
  (generated)
  "/cache/main-1/main.aux"
  "/cache/main-1/main.pdf"
  (rewritten before read)
`

it('reads the inputs from the record of a build', () => {
  const { found, missing } = inputsFromRecord(RECORD, { root: '/paper/main.tex', buildDir: '/cache/main-1' })
  expect(found.sort()).toEqual([
    '/paper/figs/a.pdf',
    '/paper/main.tex',
    '/paper/refs.bib',
    '/paper/sections/one two.tex',
    '/paper/sections/open.tex'
  ])
  expect(missing).toEqual(['/paper/figs/missing'])
})

describe('InputWatch', () => {
  let dir, watch, onChange
  const at = (name) => path.join(dir, name)
  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'marktext-inputs-')))
    fs.writeFileSync(at('a.tex'), 'one')
    onChange = vi.fn()
    watch = new InputWatch(onChange)
    await watch.update({ found: [at('a.tex')], missing: [at('plot'), at('nowhere/b.tex')] }, Date.now() + 1000)
  })
  afterEach(() => {
    watch.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const told = (files) => vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(files), 2000)

  it('tells of a file written in place, and of one put in its place', async () => {
    fs.writeFileSync(at('a.tex'), 'two')
    await told([at('a.tex')])
    onChange.mockClear()
    fs.writeFileSync(at('other'), 'three')
    fs.renameSync(at('other'), at('a.tex'))
    await told([at('a.tex')])
    onChange.mockClear()
    fs.writeFileSync(at('a.tex'), 'four')
    await told([at('a.tex')])
  })

  it('tells of a missing figure that arrives, and of nothing else', async () => {
    fs.writeFileSync(at('unrelated.txt'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(onChange).not.toHaveBeenCalled()
    fs.writeFileSync(at('plot.pdf'), 'x')
    await told([at('plot.pdf')])
  })

  it('says nothing of an event with no change behind it', async () => {
    watch.note(at('a.tex')) // as macOS reports a change from before the watch
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('tells of a file that changed while the build that first read it ran', async () => {
    fs.writeFileSync(at('b.tex'), 'x')
    await watch.update({ found: [at('a.tex'), at('b.tex')], missing: [] }, Date.now() - 5000)
    await told([at('b.tex')])
  })
})
