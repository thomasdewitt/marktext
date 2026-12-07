// Images into the document: a reference to the file where it is, never a copy.

import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { markdown } from '@/editor/languages/markdown'
import { dropImages, imageInput, imageMarkdown, imageSource, insertImage, pasteImage } from '@/editor/languages/markdown/imageInput'
import { parsed, withCaret } from './markdownHelpers'

const DOC = '/home/t/notes/journal/today.md'

describe('Images: how the document refers to a file', () => {
  it('writes a path relative to the document when that is shorter', () => {
    expect(imageSource('/home/t/notes/journal/fig.png', DOC, path.posix)).toBe('fig.png')
    expect(imageSource('/home/t/notes/figs/a.png', DOC, path.posix)).toBe('../figs/a.png')
  })

  it('keeps the absolute path when the relative one is longer, or the document is not saved', () => {
    expect(imageSource('/tmp/a.png', DOC, path.posix)).toBe('/tmp/a.png')
    expect(imageSource('/home/t/notes/journal/fig.png', null, path.posix)).toBe('/home/t/notes/journal/fig.png')
  })

  it('encodes what would end the path or read as URL syntax', () => {
    expect(imageSource('/home/t/notes/journal/my fig #2 (a) 50%.png', DOC, path.posix)).toBe(
      'my%20fig%20%232%20%28a%29%2050%25.png'
    )
  })

  it('writes Windows paths with forward slashes, and keeps one on another drive absolute', () => {
    expect(imageSource('C:\\notes\\figs\\a.png', 'C:\\notes\\today.md', path.win32)).toBe('figs/a.png')
    expect(imageSource('D:\\a.png', 'C:\\notes\\today.md', path.win32)).toBe('D:\\a.png')
  })

  it('names the image after its file, without the extension', () => {
    expect(imageMarkdown('/home/t/notes/journal/sonde.profile.png', DOC, path.posix)).toBe('![sonde.profile](sonde.profile.png)')
    expect(imageMarkdown('/home/t/notes/journal/[draft].png', DOC, path.posix)).toBe('![\\[draft\\]]([draft].png)')
  })
})

/**
 * An editor view, as far as the image input uses one, on `text` (| marks the
 * caret, «…| a selection), with a host whose parts a test may replace.
 */
const viewOf = (text, { pathname = DOC, host = {}, dropAt = null } = {}) => {
  const warnings = []
  const fullHost = {
    path: path.posix,
    pathOf: (file) => file.path ?? '',
    clipboardFilePath: () => '',
    warn: (warning) => warnings.push(`${warning.title}: ${warning.message}`),
    ...host
  }
  const anchor = text.indexOf('«')
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  const doc = plain.replace('|', '')
  const selection = EditorSelection.range(anchor >= 0 ? anchor : head, head)
  return {
    state: parsed(EditorState.create({ doc, selection, extensions: [markdown({ pathname }), imageInput(fullHost)] })),
    dispatch(spec) {
      this.state = this.state.update(spec).state
    },
    focus() {},
    posAtCoords: () => dropAt,
    warnings
  }
}

const file = (name, type = 'image/png') => ({ path: name, type })

/** A drop or paste event that records whether its default was prevented. */
const event = (fields) => ({
  ...fields,
  prevented: false,
  preventDefault() {
    this.prevented = true
  }
})

const clipboard = ({ html = '', items = [] } = {}) => ({
  getData: (type) => (type === 'text/html' ? html : ''),
  items: items.map((type) => ({ type }))
})

describe('Images: insertImage', () => {
  it('puts the image at the caret, the caret after it', () => {
    const view = viewOf('See |here.')
    expect(insertImage(view, '/home/t/notes/journal/fig.png')).toBe(true)
    expect(withCaret(view.state)).toBe('See ![fig](fig.png)|here.')
  })

  it('takes the place of selected text', () => {
    const view = viewOf('See «this| figure.')
    insertImage(view, '/home/t/notes/journal/fig.png')
    expect(withCaret(view.state)).toBe('See ![fig](fig.png)| figure.')
  })

  it('does not go into code or math', () => {
    for (const text of ['```\nco|de\n```', '$$\nx|\n$$', 'a `co|de` b', 'a $x|$ b']) {
      const view = viewOf(text)
      expect(insertImage(view, '/a.png')).toBe(false)
      expect(view.state.doc.toString()).toBe(text.replace('|', ''))
    }
  })

  it('needs the host, and says so', () => {
    const state = parsed(EditorState.create({ doc: 'a', extensions: markdown({ pathname: DOC }) }))
    expect(() => insertImage({ state }, '/a.png')).toThrow('No image host')
  })
})

describe('Images: a drop', () => {
  it('puts the dropped images at the drop position, one per line', () => {
    const view = viewOf('One two|', { dropAt: 4 })
    const drop = event({ dataTransfer: { files: [file('/home/t/notes/journal/a.png'), file('/data/b.jpg', 'image/jpeg')] } })
    expect(dropImages(drop, view)).toBe(true)
    expect(drop.prevented).toBe(true)
    expect(withCaret(view.state)).toBe('One ![a](a.png)\n![b](/data/b.jpg)|two')
  })

  it('leaves a drop with no image file to the editor', () => {
    const view = viewOf('One|', { dropAt: 0 })
    const drop = event({ dataTransfer: { files: [file('/a.md', 'text/markdown')] } })
    expect(dropImages(drop, view)).toBe(false)
    expect(drop.prevented).toBe(false)
  })

  it('warns when the image is no file on disk, or would land in code', () => {
    const noPath = viewOf('One|', { dropAt: 0 })
    expect(dropImages(event({ dataTransfer: { files: [{ type: 'image/png' }] } }), noPath)).toBe(true)
    expect(noPath.warnings).toEqual(['Drop image: The dropped image is not a file on disk, so there is nothing to refer to.'])

    const inCode = viewOf('```\ncode\n```|', { dropAt: 6 })
    expect(dropImages(event({ dataTransfer: { files: [file('/a.png')] } }), inCode)).toBe(true)
    expect(inCode.state.doc.toString()).toBe('```\ncode\n```')
    expect(inCode.warnings).toEqual(['Drop image: An image cannot go inside code or math.'])
  })
})

describe('Images: a paste', () => {
  it('refers to an image file copied to the clipboard', () => {
    const view = viewOf('See |', { host: { clipboardFilePath: () => '/home/t/notes/journal/shot.png' } })
    const paste = event({ clipboardData: clipboard({ items: ['image/png'] }) })
    expect(pasteImage(paste, view)).toBe(true)
    expect(paste.prevented).toBe(true)
    expect(withCaret(view.state)).toBe('See ![shot](shot.png)|')
  })

  it('refuses an image that is only pixels, with a warning, and inserts nothing', () => {
    const view = viewOf('See |')
    const paste = event({ clipboardData: clipboard({ items: ['image/png'] }) })
    expect(pasteImage(paste, view)).toBe(true)
    expect(paste.prevented).toBe(true)
    expect(view.state.doc.toString()).toBe('See ')
    expect(view.warnings).toHaveLength(1)
    expect(view.warnings[0]).toMatch(/^Paste image: No source file path available/)
  })

  it('leaves text, HTML, and a copied file that is not an image to the editor', () => {
    const notImage = viewOf('|', { host: { clipboardFilePath: () => '/home/t/data.csv' } })
    expect(pasteImage(event({ clipboardData: clipboard() }), notImage)).toBe(false)
    // As in Muya: when the clipboard has HTML, an image on it is not pasted.
    const html = viewOf('|')
    expect(pasteImage(event({ clipboardData: clipboard({ html: '<img src="x">', items: ['image/png'] }) }), html)).toBe(false)
    expect(html.warnings).toEqual([])
  })
})
