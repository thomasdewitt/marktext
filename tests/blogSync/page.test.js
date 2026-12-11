// The text of a blog page as sync reads it (src/common/blogSync/page.js).

import { describe, expect, it } from 'vitest'
import katex from 'katex'
import { bodyElements, contextAtIndex, indexAtPoint, pointAtIndex, readPage } from '../../src/common/blogSync/page'
import { PLACEHOLDER } from '../../src/common/latex/syncMatch'
import { findTextNode, parseHtml } from '../blogPreview/htmlNodes'

const elementsOf = (html) => parseHtml(html).childNodes.filter((n) => n.nodeType === 1)
// Placeholders as ¤, KaTeX's zero-width spaces left out, white space collapsed.
const shown = (text) => text.replace(new RegExp(PLACEHOLDER, 'g'), '¤').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim()

describe('the article body of a page', () => {
  it('is the elements between the MarkText markers', () => {
    const container = parseHtml(
      '<p>before</p><!-- marktext:body:begin sha256=abc --><h2>a</h2>\n<p>b</p><!-- marktext:body:end --><p>after</p>'
    )
    expect(bodyElements(container).map((e) => e.tagName)).toEqual(['H2', 'P'])
  })

  it('is all the children without markers', () => {
    expect(bodyElements(parseHtml('<p>a</p> <ul><li>b</li></ul>')).map((e) => e.tagName)).toEqual(['P', 'UL'])
  })
})

describe('readPage', () => {
  it('reads math as KaTeX’s glyphs, without its MathML copy', () => {
    const page = readPage(elementsOf(`<p>so ${katex.renderToString('x^2')} holds</p>`))
    expect(shown(page.text)).toBe('so x2 holds')
  })

  it('reads a footnote reference (tooltip and all) and a picture as one placeholder each', () => {
    const page = readPage(
      elementsOf('<p>note<a class="footnote-ref" href="#fn1"><sup>1</sup><span class="tooltip">the note</span></a> and <img src="a.png"> end</p>')
    )
    expect(shown(page.text)).toBe('note¤ and ¤ end')
  })

  it('leaves out a footnote\'s links back to its citations', () => {
    const page = readPage(elementsOf(
      '<section class="footnotes"><ol><li id="fn1"><p>The note.</p>' +
      '<a href="#fnref1" class="footnote-back">↩︎<sup>1</sup></a> <a href="#fnref2" class="footnote-back">↩︎<sup>2</sup></a></li></ol></section>'
    ))
    expect(shown(page.text)).toBe('The note.')
  })

  it('separates blocks, and leaves out scripts and frames', () => {
    const page = readPage(elementsOf('<h2>Title</h2><p>one<br>two</p><script>x()</script><iframe src="p.html"></iframe><ul><li>a</li><li>b</li></ul>'))
    expect(page.text.split(/\s+/).filter(Boolean)).toEqual(['Title', 'one', 'two', 'a', 'b'])
  })
})

describe('points and indices', () => {
  const root = parseHtml('<p>alpha <em>beta</em> gamma<a class="footnote-ref"><sup>2</sup></a></p>')
  const page = readPage(root.childNodes)

  it('go from a DOM point to an index of the text and back', () => {
    const beta = findTextNode(root, 'beta')
    const index = indexAtPoint(page, beta, 2)
    expect(page.text.slice(index, index + 2)).toBe('ta')
    expect(pointAtIndex(page, index)).toEqual({ node: beta, offset: 2 })
  })

  it('take a point inside a placeholder’s element to the placeholder', () => {
    const sup = findTextNode(root, '2')
    const index = indexAtPoint(page, sup, 0)
    expect(page.text[index]).toBe(PLACEHOLDER)
    expect(pointAtIndex(page, index)).toMatchObject({ generated: true, offset: 0 })
  })

  it('take an element and a child index to the first text at or after that child', () => {
    const p = root.childNodes[0]
    expect(page.text.slice(indexAtPoint(page, p, 1), indexAtPoint(page, p, 1) + 4)).toBe('beta')
  })
})

describe('contextAtIndex', () => {
  const page = readPage(elementsOf('<p>one two three</p><p>four five</p>'))

  it('gives the word, the boundary in it and the words around, across blocks', () => {
    const at = page.text.indexOf('three') + 2
    expect(contextAtIndex(page, at, 2)).toMatchObject({ word: 'three', offset: 2, before: ['one', 'two'], after: ['four', 'five'] })
  })

  it('gives the end of a word for a boundary right after it', () => {
    const at = page.text.indexOf('two') + 3
    expect(contextAtIndex(page, at)).toMatchObject({ word: 'two', offset: 3 })
  })

  it('says how far through the text the index is', () => {
    expect(contextAtIndex(page, page.text.length / 2).fraction).toBeCloseTo(0.5)
  })
})
