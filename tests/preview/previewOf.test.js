import { describe, expect, it } from 'vitest'
import { pairedPage, previewOf } from '../../src/renderer/src/components/preview/previewOf'

describe('pairedPage', () => {
  it('reads a missing blogPost as unpaired', () => {
    expect(pairedPage({ pathname: '/a.md' })).toBeNull()
    expect(pairedPage({ blogPost: null })).toBeNull()
    expect(pairedPage({ blogPost: { htmlPath: '/p/index.html' } })).toBe('/p/index.html')
  })
})

describe('previewOf', () => {
  it('is nothing for no tab and for a plain note', () => {
    expect(previewOf(null)).toBeNull()
    expect(previewOf({ filename: 'note.md', pathname: '/n/note.md', blogPost: null })).toBeNull()
    expect(previewOf({ filename: 'refs.bib', pathname: '/p/refs.bib' })).toBeNull()
  })

  it('is the page of a blog post', () => {
    const tab = {
      filename: 'post.md',
      pathname: '/n/post.md',
      blogPost: { htmlPath: '/site/post/index.html', held: true, revision: 3 }
    }
    expect(previewOf(tab)).toEqual({
      kind: 'page',
      path: '/site/post/index.html',
      revision: 3,
      held: true,
      title: 'post.md'
    })
  })

  it('is the PDF of a LaTeX document, once a build made one', () => {
    const tab = { filename: 'main.tex', pathname: '/p/main.tex', latex: null }
    expect(previewOf(tab)).toEqual({ kind: 'pdf', path: null, revision: 0, building: false, title: 'main.tex' })
    tab.latex = { building: true, pdf: '/cache/main-abc/main.pdf', revision: 2 }
    expect(previewOf(tab)).toEqual({
      kind: 'pdf',
      path: '/cache/main-abc/main.pdf',
      revision: 2,
      building: true,
      title: 'main.tex'
    })
  })
})
