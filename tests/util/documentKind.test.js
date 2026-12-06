import { describe, expect, it } from 'vitest'
import { documentKind, hasDocumentExtension, kindOfTab } from 'common/filesystem/documentKind'

describe('documentKind', () => {
  it('names the kind of each file the editor opens', () => {
    expect(documentKind('/notes/12-6-26.md')).toBe('markdown')
    expect(documentKind('README.TXT')).toBe('markdown')
    expect(documentKind('/paper/main.tex')).toBe('latex')
    expect(documentKind('/paper/Main.TEX')).toBe('latex')
    expect(documentKind('/paper/sources.bib')).toBe('text')
    expect(documentKind('/paper/copernicus.cls')).toBe('text')
  })

  it('is null for files the editor does not open', () => {
    expect(documentKind('/paper/main.pdf')).toBe(null)
    expect(documentKind('/paper/main.aux')).toBe(null)
    expect(documentKind('/paper/context')).toBe(null)
    expect(documentKind('')).toBe(null)
    expect(documentKind(undefined)).toBe(null)
    expect(hasDocumentExtension('/paper/main.synctex.gz')).toBe(false)
  })

  it('edits a tab with no file as Markdown', () => {
    expect(kindOfTab({ pathname: '' })).toBe('markdown')
    expect(kindOfTab({ pathname: '/paper/main.tex' })).toBe('latex')
    expect(kindOfTab(null)).toBe('markdown')
  })
})
