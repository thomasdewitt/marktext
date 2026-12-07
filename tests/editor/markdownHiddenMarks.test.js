// Markup hidden where the selection is not (decorations.js, HIDE_MARKS): the
// marks of an inline span while neither end of the selection is inside or
// beside it, a link's target only while an end is at or after its ], and a
// heading's #s while neither end is on its line.

import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { decorations, markdown } from '@/editor/languages/markdown'
import { randomMarkdown, rng } from '../fuzz/markdownGen.mjs'
import { marked, mdState, parsed } from './markdownHelpers'

/** The hidden pieces of a text with | at the caret, or «…| around a selection. */
const hidden = (text) => {
  const anchor = text.indexOf('«')
  if (anchor < 0) return marked(mdState(text), 'hidden')
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  return marked(mdState(plain.replace('|', ''), { caret: [anchor, head], bar: false }), 'hidden')
}

describe('Markdown layer: hidden marks', () => {
  it('hides the marks of every kind of span while the caret is away', () => {
    expect(hidden('A *b* **c** ~~d~~ `e` x^2^ H~2~O <u>u</u> <mark>m</mark> <sub>s</sub> <sup>p</sup> <https://y.org> \\* end|')).toEqual([
      '*', '*', '**', '**', '~~', '~~', '`', '`', '^', '^', '~', '~', '<u>', '</u>', '<mark>', '</mark>', '<sub>', '</sub>', '<sup>', '</sup>',
      '<', '>', '\\'
    ])
  })

  it("shows a span's marks while the caret is inside it or beside it, and only that span's", () => {
    expect(hidden('a **b|c** *d*')).toEqual(['*', '*'])
    expect(hidden('a |**bc** *d*')).toEqual(['*', '*'])
    expect(hidden('a **bc**| *d*')).toEqual(['*', '*'])
    expect(hidden('a| **bc** *d*')).toEqual(['**', '**', '*', '*'])
    expect(hidden('a <u>u|</u> b')).toEqual([])
    expect(hidden('a \\|* b')).toEqual([])
  })

  it('shows the marks of each span the caret is in, inner and outer', () => {
    expect(hidden('**a *b* c|**')).toEqual(['*', '*'])
    expect(hidden('**a *b|* c**')).toEqual([])
  })

  it('shows the marks of the spans that the anchor and the head are in, and hides those of a span the selection covers', () => {
    expect(hidden('*«a* **b** `c|`')).toEqual(['**', '**'])
    expect(hidden('«a **b** c|')).toEqual(['**', '**'])
  })

  it('keeps the brackets of [text] that is no link', () => {
    expect(hidden('a [sic] b|')).toEqual([])
    expect(hidden('a [sic] b\n\n[sic]: https://x.org|')).toEqual(['[', ']'])
  })

  it("shows a link's [ ] while the caret is in its text, and its target only from the ] on", () => {
    const link = 'See [the paper](https://x.org "T") now.'
    const at = (offset) => hidden(link.slice(0, offset) + '|' + link.slice(offset))
    const text = link.indexOf('the paper')
    const close = link.indexOf('](')
    expect(at(link.length)).toEqual(['[', ']', '(https://x.org "T")'])
    expect(at(text - 1)).toEqual(['(https://x.org "T")'])
    expect(at(text + 4)).toEqual(['(https://x.org "T")'])
    expect(at(close)).toEqual(['(https://x.org "T")'])
    expect(at(close + 1)).toEqual([])
    expect(at(link.indexOf('x.org'))).toEqual([])
    expect(at(link.indexOf(' now'))).toEqual([])
    expect(at(link.indexOf(' now') + 1)).toEqual(['[', ']', '(https://x.org "T")'])
  })

  it("hides a reference link's [label] the same way, and keeps the definition's markup", () => {
    const doc = 'A [text][r] b.\n\n[r]: https://r.org'
    expect(hidden(`${doc}|`)).toEqual(['[', ']', '[r]'])
    expect(hidden(doc.replace('text', 'te|xt'))).toEqual(['[r]'])
    expect(hidden(doc.replace('[r] b', '[|r] b'))).toEqual([])
  })

  it('keeps everything hidden for a selection from before a link to after it', () => {
    expect(hidden('«See [the paper](https://x.org) now|.')).toEqual(['[', ']', '(https://x.org)'])
  })

  it('splits a hidden target that crosses a line into one piece per line', () => {
    expect(hidden('a [b](u "t\nv") c\n\nx|')).toEqual(['[', ']', '(u "t', 'v")'])
  })

  it("hides an ATX heading's #s, and the spaces after them, while the caret is on another line", () => {
    expect(hidden('## Title\n\nx|')).toEqual(['## '])
    expect(hidden('## Ti|tle\n\nx')).toEqual([])
    expect(hidden('|## Title\n\nx')).toEqual([])
    expect(hidden('## Title ##\n\nx|')).toEqual(['## ', ' ##'])
    expect(hidden('> ## Title\n\nx|')).toEqual(['## '])
    expect(hidden('##\n\nx|')).toEqual(['##'])
    // The underline of a Setext heading is a line of its own, and stays.
    expect(hidden('Title\n---\n\nx|')).toEqual([])
  })

  it('never hides markup that an end of a random selection is in or beside', () => {
    const seeds = Number(process.env.MT_MD_FUZZ_SEEDS || 200)
    for (let seed = 1; seed <= seeds; seed++) {
      const doc = randomMarkdown(seed, { footnote: true })
      const r = rng(seed)
      const ends = [r.int(0, doc.length), r.int(0, doc.length)]
      const state = parsed(EditorState.create({ doc, selection: EditorSelection.range(...ends), extensions: markdown() }))
      for (const spec of decorations(state, 0, doc.length).filter((spec) => spec.hide)) {
        const where = `seed ${seed}, ends ${ends}, hidden ${JSON.stringify(state.sliceDoc(spec.from, spec.to))} at ${spec.from}`
        expect(spec.to > spec.from, where).toBe(true)
        expect(state.doc.lineAt(spec.from).to >= spec.to, where).toBe(true)
        for (const end of ends) expect(spec.from <= end && end <= spec.to, where).toBe(false)
      }
    }
  })
})
