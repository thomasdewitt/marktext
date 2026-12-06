// What a LaTeX build is asked for and given, and how its result is kept on
// the tabs (src/renderer/src/store/latexBuilds.js).

import { describe, expect, it } from 'vitest'
import {
  EMPTY_LATEX_BUILD,
  afterBuild,
  tabsOfBuild,
  tabsToBuild,
  unsavedInputs
} from '../../src/renderer/src/store/latexBuilds'

const UTF8 = { encoding: 'utf8', isBom: false }
const tab = (id, pathname, more = {}) => ({
  id,
  pathname,
  markdown: `text of ${id}`,
  isSaved: true,
  encoding: UTF8,
  lineEnding: 'lf',
  adjustLineEndingOnSave: false,
  latex: null,
  ...more
})

describe('unsavedInputs', () => {
  it('gives the unsaved LaTeX files and the files beside them, with how a save would write them', () => {
    const tabs = [
      tab('a', '/p/main.tex', { isSaved: false }),
      tab('b', '/p/sections/two.tex'),
      tab('c', '/p/macros.sty', { isSaved: false }),
      tab('d', '/notes/today.md', { isSaved: false }),
      tab('e', undefined, { isSaved: false })
    ]
    expect(unsavedInputs(tabs)).toEqual([
      { pathname: '/p/main.tex', text: 'text of a', options: { encoding: UTF8, lineEnding: 'lf', adjustLineEndingOnSave: false } },
      { pathname: '/p/macros.sty', text: 'text of c', options: { encoding: UTF8, lineEnding: 'lf', adjustLineEndingOnSave: false } }
    ])
  })
})

describe('tabsToBuild', () => {
  const main = tab('a', '/p/main.tex', { latex: { root: '/p/main.tex' } })
  const two = tab('b', '/p/sections/two.tex', { latex: { root: '/p/main.tex' } })
  const other = tab('c', '/q/paper.tex', { latex: { root: '/q/paper.tex' } })
  const fresh = tab('d', '/r/new.tex')
  const bib = tab('e', '/p/sources.bib')
  const note = tab('f', '/notes/today.md')
  const tabs = [main, two, other, fresh, bib, note]

  it('builds a .tex by its own tab', () => {
    expect(tabsToBuild(tabs, two)).toEqual([two])
  })

  it('builds every open document once for a file beside them', () => {
    expect(tabsToBuild(tabs, bib)).toEqual([main, other, fresh])
  })

  it('builds nothing for a Markdown file or a tab with no file', () => {
    expect(tabsToBuild(tabs, note)).toEqual([])
    expect(tabsToBuild(tabs, tab('g', undefined))).toEqual([])
  })
})

describe('tabsOfBuild', () => {
  it('names the tab that asked and the other tabs of its document', () => {
    const main = tab('a', '/p/main.tex', { latex: { root: '/p/main.tex' } })
    const two = tab('b', '/p/sections/two.tex')
    const three = tab('c', '/p/sections/three.tex', { latex: { root: '/p/main.tex' } })
    const other = tab('d', '/q/paper.tex', { latex: { root: '/q/paper.tex' } })
    expect(tabsOfBuild([main, two, three, other], 'b', '/p/main.tex')).toEqual([main, two, three])
    expect(tabsOfBuild([main, two, three, other], 'b', null)).toEqual([two])
  })
})

describe('afterBuild', () => {
  const result = { ok: true, root: '/p/main.tex', pdf: '/c/shown/main.pdf', pdfChangedAt: 10, errors: [], warnings: [] }

  it('counts a revision for each PDF to draw again', () => {
    const first = afterBuild(null, result)
    expect(first).toMatchObject({ building: false, ok: true, root: '/p/main.tex', pdf: '/c/shown/main.pdf', revision: 1 })
    // The same PDF again: nothing to draw.
    expect(afterBuild(first, result).revision).toBe(1)
    expect(afterBuild(first, { ...result, pdfChangedAt: 11 }).revision).toBe(2)
  })

  it('reports a build’s errors while the PDF on show stays', () => {
    const first = afterBuild(null, result)
    const errors = [{ file: '/p/main.tex', line: 3, message: 'Undefined control sequence.' }]
    expect(afterBuild(first, { ...result, ok: false, errors })).toMatchObject({ ok: false, errors, revision: 1 })
  })

  it('keeps the PDF when no build could run', () => {
    const first = afterBuild(null, result)
    const failure = { code: 'NO_LATEXMK', message: 'Could not start latexmk' }
    expect(afterBuild(first, { failure })).toMatchObject({ ok: false, failure, pdf: '/c/shown/main.pdf', revision: 1 })
    expect(afterBuild(undefined, { failure })).toMatchObject({ ...EMPTY_LATEX_BUILD, ok: false, failure })
  })
})
