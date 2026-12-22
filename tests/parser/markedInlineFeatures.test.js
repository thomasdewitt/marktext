import { describe, expect, it } from 'vitest'
import marked, { Renderer } from '../../src/common/marked'

describe('marked inline and extension features', () => {
  it('renders front matter blocks with dedicated markup', () => {
    const html = marked('---\ntitle: Notes\n---\n\n# Heading')

    expect(html).toContain('<pre class="front-matter">')
    expect(html).toContain('title: Notes')
  })

  it('renders footnotes and back references when enabled', () => {
    const html = marked('Reference[^a]\n\n[^a]: Footnote text', { footnote: true })

    expect(html).toContain('class="footnote-ref"')
    expect(html).toContain('<section class="footnotes"')
    expect(html).toContain('role="doc-backlink"')
  })

  it('gives each citation of a footnote its own id, and the footnote a link back to each', () => {
    const html = marked('First[^a] and again[^a], then[^b].\n\n# Heading[^a]\n\n[^a]: Cited three times.\n\n[^b]: Cited once.', { footnote: true })

    const refIds = [...html.matchAll(/class="footnote-ref" id="(fnref\d+)"/g)].map((m) => m[1])
    expect(refIds).toHaveLength(4)
    expect(new Set(refIds).size).toBe(4)
    const [a1, a2, b, a3] = refIds

    const itemA = html.match(/<li id="fn\d+" role="doc-endnote"><p>Cited three times\.[\s\S]*?<\/li>/)[0]
    const backA = [...itemA.matchAll(/<a href="#(fnref\d+)" class="footnote-back" role="doc-backlink">↩︎<sup>(\d)<\/sup><\/a>/g)]
    expect(backA.map((m) => m[1])).toEqual([a1, a2, a3])
    expect(backA.map((m) => m[2])).toEqual(['1', '2', '3'])

    const itemB = html.match(/<li id="fn\d+" role="doc-endnote"><p>Cited once\.[\s\S]*?<\/li>/)[0]
    expect(itemB).toContain(`<a href="#${b}" class="footnote-back" role="doc-backlink">↩︎</a></li>`)
  })

  it('gives a text the same ids each time it is rendered', () => {
    const md = 'One[^a] and two[^b].\n\n[^a]: First.\n\n[^b]: Second.'
    expect(marked(md, { footnote: true })).toBe(marked(md, { footnote: true }))
  })

  it('ends a footnote definition at the next definition line, with no blank line between', () => {
    const md = 'A[^1] B[^named] C[^3].\n\n[^1]:\n    First note.\n\n    Its second paragraph.\n[^named]: Second note.\n\n[^3]: Third note.'
    const html = marked(md, { footnote: true })

    expect(html.match(/<sup>[^<]*<\/sup>/g)).toEqual(['<sup>1</sup>', '<sup>2</sup>', '<sup>3</sup>'])
    const items = html.match(/<li id="fn[^"]*" role="doc-endnote">[\s\S]*?<\/li>/g)
    expect(items).toHaveLength(3)
    expect(items[0]).toContain('Its second paragraph.')
    expect(items[0]).not.toContain('Second note.')
    expect(items[1]).toContain('Second note.')
  })

  it('uses custom emoji renderer when provided', () => {
    const html = marked('Hi :rocket:', {
      emojiRenderer: (emoji) => `<emoji>${emoji}</emoji>`
    })

    expect(html).toContain('<emoji>rocket</emoji>')
  })

  it('renders superscript and subscript when enabled', () => {
    const html = marked('x^2^ and H~2~O', { superSubScript: true })

    expect(html).toContain('<sup>2</sup>')
    expect(html).toContain('<sub>2</sub>')
  })

  it('supports hard line breaks in breaks mode', () => {
    const html = marked('line1\nline2', { breaks: true })

    expect(html).toContain('line1<br>')
  })

  it('escapes inline markdown when disableInline is enabled', () => {
    const html = marked('**bold** and <span>x</span>', { disableInline: true })

    expect(html).toContain('<p>**bold** and &lt;span&gt;x&lt;/span&gt;</p>')
  })

  it('uses xhtml style self-closing tags when enabled', () => {
    const html = marked('line  \nnext\n\n![x](/tmp/a.png)', { breaks: true, xhtml: true })

    expect(html).toContain('<br/>')
    expect(html).toContain('/>')
  })

  it('renders an unclosed angle-bracket link as plain text without destroying the paragraph', () => {
    // Previously a bare `return` inside output() aborted the whole inline
    // render, so the paragraph rendered as the literal word "undefined".
    const html = marked('hello [text](<foo) world')

    expect(html).not.toContain('undefined')
    expect(html).toContain('hello')
    expect(html).toContain('world')
    expect(html).toContain('[text]')
  })

  it('still renders a properly closed angle-bracket link', () => {
    const html = marked('[text](<foo>)')

    expect(html).toContain('<a href="foo">text</a>')
  })

  it('opens no formula at a $ right after another $, as the editor reads it', () => {
    const renderer = new Renderer()
    renderer.inlineMath = (math, display) => `[${display ? 'D' : 'M'}:${math}]`
    const inline = (text) => marked(text, { math: true, renderer }).trim()

    expect(inline('$$$$are from liquid $q_l$ and ice $q_i$ here')).toBe('<p>$$$$are from liquid [M:q_l] and ice [M:q_i] here</p>')
    expect(inline('a $$$x$ b')).toBe('<p>a $$$x$ b</p>')
    expect(inline('costs \\$$x$ here')).toBe('<p>costs $[M:x] here</p>')
    expect(inline('a $x^2$ and $$y$$ b')).toBe('<p>a [M:x^2] and [D:y] b</p>')
  })

  it('leaves a $ that is not closed yet as text, as the editor reads it', () => {
    const renderer = new Renderer()
    renderer.inlineMath = (math, display) => `[${display ? 'D' : 'M'}:${math}]`
    const inline = (text) => marked(text, { math: true, renderer }).trim()

    expect(inline('with $F(0)=0. If we zoom such that $x = y$, then $z$:')).toBe('<p>with $F(0)=0. If we zoom such that [M:x = y], then [M:z]:</p>')
    expect(inline('a $x and ($y$) b')).toBe('<p>a $x and ([M:y]) b</p>')
    expect(inline('costs $5 and $6')).toBe('<p>costs $5 and $6</p>')
    expect(inline('a $ x $ b, $y = $')).toBe('<p>a [M: x ] b, [M:y = ]</p>')
  })

  it('renders a link immediately following inline math', () => {
    const html = marked('$E=mc^2$[Wikipedia](https://en.wikipedia.org/)', { math: true })

    expect(html).toContain('<a href="https://en.wikipedia.org/">Wikipedia</a>')
    expect(html).not.toContain('[Wikipedia]')
  })

  it('renders an HTML tag immediately following inline math', () => {
    const html = marked('$x$<br>', { math: true })

    expect(html).toContain('<br>')
    expect(html).not.toContain('&lt;br&gt;')
  })

  it('renders a link immediately following an emoji', () => {
    const html = marked(':smile:[link](https://x.com/)', {
      emoji: true,
      emojiRenderer: (emoji) => `<emoji>${emoji}</emoji>`
    })

    expect(html).toContain('<a href="https://x.com/">link</a>')
    expect(html).not.toContain('[link]')
  })

  it('renders a link immediately following superscript', () => {
    const html = marked('x^2^[link](https://x.com/)', { superSubScript: true })

    expect(html).toContain('<sup>2</sup>')
    expect(html).toContain('<a href="https://x.com/">link</a>')
    expect(html).not.toContain('[link]')
  })
})
