// What a Cmd/Ctrl+click on a Markdown link follows (languages/markdown/links.js).

import { describe, expect, it } from 'vitest'
import { linkAt } from '@/editor/languages/markdown/links'
import { mdState } from './markdownHelpers'

/** What a click at `|` in `text` follows: the target, `line N`, or null; and the link's source. */
const follows = (text) => {
  const at = text.indexOf('|')
  const state = mdState(text.replace('|', ''), { caret: 0, bar: false })
  const link = linkAt(state, at)
  if (!link) return null
  return ['href' in link ? link.href : `line ${link.line}`, state.sliceDoc(link.from, link.to)]
}

describe('Markdown: the link a Cmd/Ctrl+click follows', () => {
  it('follows an inline link from its text, its target or its title', () => {
    const link = ['https://x.org/paper', '[the paper](https://x.org/paper "T")']
    expect(follows('see [the pa|per](https://x.org/paper "T") now')).toEqual(link)
    expect(follows('see [the paper](https://x.o|rg/paper "T") now')).toEqual(link)
    expect(follows('see [the paper](https://x.org/paper "|T") now')).toEqual(link)
    expect(follows('see |[the paper](https://x.org/paper "T") now')).toEqual(link)
    expect(follows('[a](<my notes.md>|)')).toEqual(['my notes.md', '[a](<my notes.md>)'])
    expect(follows('[a](../b/c.md|)')).toEqual(['../b/c.md', '[a](../b/c.md)'])
  })

  it('follows a reference link to its definition, labels matched without regard to case or spacing', () => {
    const doc = (link) => `${link}\n\n[the  Lab]: https://r.org\n[lab]: https://second.org`
    expect(follows(doc('[te|xt][The Lab]'))).toEqual(['https://r.org', '[text][The Lab]'])
    expect(follows(doc('[the lab|][]'))).toEqual(['https://r.org', '[the lab][]'])
    expect(follows(doc('[the| lab]'))).toEqual(['https://r.org', '[the lab]'])
    expect(follows(doc('[|lab]'))).toEqual(['https://second.org', '[lab]'])
    // A definition inside a quote counts; a label with no definition is no link.
    expect(follows('[x|]\n\n> [x]: https://q.org')).toEqual(['https://q.org', '[x]'])
    expect(follows('[nowh|ere]')).toBeNull()
    expect(follows('[empty|]()')).toBeNull()
  })

  it('follows autolinks and bare addresses, www. and e-mail ones made whole', () => {
    expect(follows('a <https://au|to.org> b')).toEqual(['https://auto.org', '<https://auto.org>'])
    expect(follows('a https://bare.org/x|y b')).toEqual(['https://bare.org/xy', 'https://bare.org/xy'])
    expect(follows('a www.w|.org b')).toEqual(['http://www.w.org', 'www.w.org'])
    expect(follows('a <me@ex|ample.org> b')).toEqual(['mailto:me@example.org', '<me@example.org>'])
    expect(follows('[lab]: https://def|.org')).toEqual(['https://def.org', 'https://def.org'])
  })

  it('goes to the heading whose export id a #name gives, or nowhere when none has it', () => {
    const doc = (link) => `# Intro\n\n${link}\n\n## Q&A section\n\nIntro\n=====\n\n## Café\n\n## 日本`
    expect(follows(doc('[up](#int|ro)'))).toEqual(['line 1', '[up](#intro)'])
    expect(follows(doc('[qa](#qa-sect|ion)'))).toEqual(['line 5', '[qa](#qa-section)'])
    // The second "Intro" is numbered, as an export numbers it.
    expect(follows(doc('[again](#intro-|1)'))).toEqual(['line 7', '[again](#intro-1)'])
    expect(follows(doc('[c](#cafe|)'))).toEqual(['line 10', '[c](#cafe)'])
    // A fragment is percent-decoded, as a browser decodes it; "Café" has the id "cafe".
    expect(follows(doc('[j](#%E6%97%A5%E6%9C%AC|)'))).toEqual(['line 12', '[j](#%E6%97%A5%E6%9C%AC)'])
    expect(follows(doc('[j](#日本|)'))).toEqual(['line 12', '[j](#日本)'])
    expect(follows(doc('[c](#caf%C3%A9|)'))).toEqual(['line null', '[c](#caf%C3%A9)'])
    expect(follows(doc('[gone](#nowh|ere)'))).toEqual(['line null', '[gone](#nowhere)'])
  })

  it('follows nothing from an image, code, a footnote or plain text', () => {
    expect(follows('![a|lt](x.png)')).toBeNull()
    expect(follows('![alt](x.p|ng)')).toBeNull()
    expect(follows('`[a](h|ttps://x.org)`')).toBeNull()
    expect(follows('note[^|1]\n\n[^1]: text')).toBeNull()
    expect(follows('plain te|xt')).toBeNull()
  })

  it('follows a link holding formatting, and one in a task item', () => {
    expect(follows('[**bo|ld**](https://x.org)')).toEqual(['https://x.org', '[**bold**](https://x.org)'])
    expect(follows('- [ ] [ta|sk](t.md)')).toEqual(['t.md', '[task](t.md)'])
  })
})
