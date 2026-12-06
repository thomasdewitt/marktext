// Images are shown below the line their ![alt](path) is on, read from the
// file's folder when the path is relative. The layer keeps track of them edit
// by edit; after any edit it shows what a fresh read would.

import { describe, expect, it } from 'vitest'
import { Compartment, EditorState } from '@codemirror/state'
import { markdown } from '@/editor/languages/markdown'
import { imageURL, shownImages } from '@/editor/languages/markdown/images'
import { mdState, parsed } from './markdownHelpers'

const NOTE = '/home/me/notes/today.md'

describe('Markdown layer: image paths', () => {
  it('reads a relative path against the folder of the file', () => {
    expect(imageURL('fig.png', NOTE)).toBe('file:///home/me/notes/fig.png')
    expect(imageURL('./img/fig.png', NOTE)).toBe('file:///home/me/notes/img/fig.png')
    expect(imageURL('../fig.png', NOTE)).toBe('file:///home/me/fig.png')
  })

  it('keeps absolute paths and URLs as they are', () => {
    expect(imageURL('/tmp/fig.png', NOTE)).toBe('file:///tmp/fig.png')
    expect(imageURL('https://x.org/a.png', NOTE)).toBe('https://x.org/a.png')
    expect(imageURL('data:image/png;base64,AAAA', NOTE)).toBe('data:image/png;base64,AAAA')
  })

  it('reads spaces and percent escapes in the path, and # or % in folder names, as a browser would', () => {
    expect(imageURL('my fig.png', NOTE)).toBe('file:///home/me/notes/my%20fig.png')
    expect(imageURL('my%20fig.png', NOTE)).toBe('file:///home/me/notes/my%20fig.png')
    expect(imageURL('fig.png', '/home/me/C# 100%/a.md')).toBe('file:///home/me/C%23%20100%25/fig.png')
  })

  it('reads Windows paths', () => {
    expect(imageURL('img\\fig.png', 'C:\\Users\\me\\a.md')).toBe('file:///C:/Users/me/img/fig.png')
    expect(imageURL('D:\\pics\\fig.png', 'C:\\Users\\me\\a.md')).toBe('file:///D:/pics/fig.png')
  })

  it('has no URL for a relative path in a file never saved', () => {
    expect(imageURL('fig.png', null)).toBeNull()
    expect(imageURL('/tmp/fig.png', null)).toBe('file:///tmp/fig.png')
  })
})

describe('Markdown layer: images below their lines', () => {
  it('shows each image below the line it ends on, several on one line in order', () => {
    const doc = 'Intro\n\n![a](a.png) and ![b](<b c.png> "title")\n\n![multi\nline](m.png)\n\nend'
    expect(shownImages(mdState(doc, { pathname: NOTE }))).toEqual([
      { line: 3, url: 'file:///home/me/notes/a.png', alt: 'a' },
      { line: 3, url: 'file:///home/me/notes/b%20c.png', alt: 'b' },
      { line: 6, url: 'file:///home/me/notes/m.png', alt: 'multi\nline' }
    ])
  })

  it('shows none for an image in code, math or a table, a reference image, or a relative path in an unsaved file', () => {
    const doc = '`![a](a.png)`\n\n```\n![b](b.png)\n```\n\n$$\n![c](c.png)\n$$\n\n| ![d](d.png) |\n|---|\n\n![e][ref]\n\n[ref]: e.png'
    expect(shownImages(mdState(doc, { pathname: NOTE }))).toEqual([])
    expect(shownImages(mdState('![a](a.png) ![b](/b.png)'))).toEqual([{ line: 1, url: 'file:///b.png', alt: 'b' }])
  })

  it('follows edits: an image typed, one put inside code, one taken out of it', () => {
    let state = mdState('Text\n\n```\n![a](a.png)\n```', { pathname: NOTE })
    expect(shownImages(state)).toEqual([])
    // Deleting the opening fence takes the image out of the code.
    state = parsed(state.update({ changes: { from: 6, to: 10 } }).state)
    expect(shownImages(state).map((image) => image.alt)).toEqual(['a'])
    state = parsed(state.update({ changes: { from: 4, insert: ' ![new](n.png)' } }).state)
    expect(shownImages(state).map((image) => [image.line, image.alt])).toEqual([[1, 'new'], [3, 'a']])
    // A backtick before it makes the first one code.
    state = parsed(state.update({ changes: [{ from: 5, insert: '`' }, { from: 19, insert: '`' }] }).state)
    expect(shownImages(state).map((image) => image.alt)).toEqual(['a'])
  })

  it('reads relative paths again when the file is saved somewhere (the layer reconfigured with its path)', () => {
    const layer = new Compartment()
    const state = parsed(EditorState.create({ doc: '![a](a.png)', extensions: layer.of(markdown()) }))
    expect(shownImages(state)).toEqual([])
    const saved = state.update({ effects: layer.reconfigure(markdown({ pathname: '/x/y.md' })) }).state
    expect(shownImages(saved)).toEqual([{ line: 1, url: 'file:///x/a.png', alt: 'a' }])
  })
})
