// The editor strikes through what an export strikes through: `~~x~~` always,
// and `~x~` too where it is not a subscript.

import { describe, expect, it } from 'vitest'
import { markdownSyntax } from '@/editor/languages/markdown/syntax'
import marked from 'common/marked'

/** The struck-through pieces of `text` as the editor reads them, marks included. */
const inEditor = (text, options) => {
  const struck = []
  markdownSyntax(options).parser.parse(text).iterate({
    enter(node) {
      if (node.name === 'Strikethrough') struck.push(text.slice(node.from, node.to))
    }
  })
  return struck
}
/** The struck-through pieces of `text` in an export. */
const inExport = (text, options) => [...marked(text, options).matchAll(/<del>(.*?)<\/del>/g)].map((match) => match[1])

describe('strikethrough with one or two tildes', () => {
  const off = { superSubScript: false }
  it.each([
    ['x ~one~ y', ['~one~'], ['one']],
    ['x ~~two~~ y', ['~~two~~'], ['two']],
    ['x ~one two~ y', ['~one two~'], ['one two']],
    ['~a~ and ~~b~~', ['~a~', '~~b~~'], ['a', 'b']],
    ['about ~5 and ~10 minutes', [], []],
    ['~/notes and ~/drafts', [], []],
    ['x ~~~three~~~ y', [], []],
    ['x ~~mixed~ y', [], []],
    ['x ~ spaced ~ y', [], []]
  ])('%s is struck through the same in the editor and in an export', (text, editor, exported) => {
    expect(inEditor(text, off)).toEqual(editor)
    expect(inExport(text, off)).toEqual(exported)
  })

  it('leaves ~x~ to subscript when subscripts are switched on', () => {
    const on = { superSubScript: true }
    expect(inEditor('H~2~O', on)).toEqual([])
    expect(inExport('H~2~O', on)).toEqual([])
    expect(inEditor('x ~~two~~ y', on)).toEqual(['~~two~~'])
    expect(inExport('x ~~two~~ y', on)).toEqual(['two'])
    expect(inEditor('x ~one two~ y', on)).toEqual(['~one two~'])
    expect(inExport('x ~one two~ y', on)).toEqual(['one two'])
    expect(inEditor('x ~~~three~~~ y', on)).toEqual([])
    expect(inExport('x ~~~three~~~ y', on)).toEqual([])
  })
})
