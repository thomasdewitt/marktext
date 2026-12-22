// The Markdown parser reads what MarkText's files hold beyond CommonMark and
// GFM (math, footnotes, \eqref, front matter) the way Muya reads it.

import { describe, expect, it } from 'vitest'
import { markdownSyntax } from '@/editor/languages/markdown/syntax'

/** The named nodes of a parse, as 'Name text' strings, in document order. */
const nodes = (doc, options) => {
  const found = []
  markdownSyntax(options).parser.parse(doc).iterate({
    enter(node) {
      if (node.name !== 'Document') found.push(`${node.name} ${doc.slice(node.from, node.to)}`)
    }
  })
  return found
}

const named = (doc, name, options) =>
  nodes(doc, options)
    .filter((node) => node.startsWith(name + ' '))
    .map((node) => node.slice(name.length + 1))

describe('Markdown parser', () => {
  it('reads front matter at the very top, closed by the same fence', () => {
    expect(named('---\ntitle: a\n---\n\n# H', 'FrontMatter')).toEqual(['---\ntitle: a\n---'])
    expect(named('+++\na = 1\n+++\ntext', 'FrontMatter')).toEqual(['+++\na = 1\n+++'])
    // Not at the top: a rule (or a setext underline).
    expect(named('text\n\n---\na\n---', 'FrontMatter')).toEqual([])
    // Unclosed: to the end, so that typing the closing fence is an edit inside it.
    expect(named('---\ntitle: a\n\n# H', 'FrontMatter')).toEqual(['---\ntitle: a\n\n# H'])
  })

  it('reads $$ lines as display math, which ends a paragraph and runs to the end when unclosed', () => {
    expect(named('text\n$$\nE = mc^2\n$$\nafter', 'DisplayMath')).toEqual(['$$\nE = mc^2\n$$'])
    expect(named('text\n$$\nE = mc^2\n$$\nafter', 'Paragraph')).toEqual(['text', 'after'])
    expect(named('$$\nx\n\ny', 'DisplayMath')).toEqual(['$$\nx\n\ny'])
    // Inside a quote and a list item.
    expect(named('> $$\n> x\n> $$\n\nend', 'DisplayMath')).toEqual(['$$\n> x\n> $$'])
    expect(named('- item\n\n  $$\n  x\n  $$\n', 'DisplayMath')).toEqual(['$$\n  x\n  $$'])
    // Indented four spaces it is code.
    expect(named('    $$\n    x', 'DisplayMath')).toEqual([])
  })

  it('reads inline math as Muya does: the next $ closes, unless another $ follows it', () => {
    expect(named('a $x^2$ b', 'InlineMath')).toEqual(['$x^2$'])
    expect(named('a $x$$ b', 'InlineMath')).toEqual([])
    expect(named('a $\\$ b', 'InlineMath')).toEqual([])
    expect(named('a \\$x$ b', 'InlineMath')).toEqual([])
    expect(named('a $$x+y$$ b', 'InlineDisplayMath')).toEqual(['$$x+y$$'])
    // A $ right after another $ opens nothing, so a run of $ opens no formula
    // with its last one; an escaped $ does not count.
    expect(named('$$$$are from liquid $q_l$ and ice $q_i$ here', 'InlineMath')).toEqual(['$q_l$', '$q_i$'])
    expect(named('a $$$x$ b', 'InlineMath')).toEqual([])
    expect(named('a $$$x$$$ b', 'InlineDisplayMath')).toEqual([])
    expect(named('costs \\$$x$ here', 'InlineMath')).toEqual(['$x$'])
    expect(named('a \\\\$$x$ b', 'InlineMath')).toEqual([])
    // Code wins over math.
    expect(named('`$x$`', 'InlineMath')).toEqual([])
  })

  it('leaves a $ that is not closed yet as text, up to the next formula', () => {
    expect(named('with $F(0)=0. If we zoom such that $\\Delta x = x$, then $1\\ge H>0$:', 'InlineMath')).toEqual(['$\\Delta x = x$', '$1\\ge H>0$'])
    expect(named('with F(0)=0$. If $x$, then', 'InlineMath')).toEqual(['$x$'])
    expect(named('a $x and ($y$) b', 'InlineMath')).toEqual(['$y$'])
    expect(named('a $x and\n$y$ b', 'InlineMath')).toEqual(['$y$'])
    expect(named('costs $5 and $6', 'InlineMath')).toEqual([])
    // A space inside still closes when the $ could not open another formula,
    // which is also how `$x + $` reads while it is being typed.
    expect(named('a $ x $ b, $x + $, $y = $', 'InlineMath')).toEqual(['$ x $', '$x + $', '$y = $'])
    expect(named('the $n$th and $C^*$-algebra', 'InlineMath')).toEqual(['$n$', '$C^*$'])
  })

  it('reads footnote references and definitions, a definition taking the lines indented under it', () => {
    const doc = 'Text[^a].\n\n[^a]: The note\n    goes on.\n\n    Second paragraph.\n\nAfter.'
    expect(named(doc, 'FootnoteReference')).toEqual(['[^a]'])
    expect(named(doc, 'FootnoteDefinition')).toEqual(['[^a]: The note\n    goes on.\n\n    Second paragraph.'])
    expect(named(doc, 'FootnoteLabel')).toEqual(['a', 'a'])
    expect(named(doc, 'Paragraph').at(-1)).toBe('After.')
    // Off: plain links and text, as the export writes them.
    expect(named(doc, 'FootnoteReference', { footnote: false })).toEqual([])
    expect(named(doc, 'FootnoteDefinition', { footnote: false })).toEqual([])
  })

  it('starts a new footnote at a definition line right after a paragraph, as GitHub does', () => {
    const doc = 'A[^a] B[^b].\n\n[^a]:\n    First note\n    goes on.\n[^b]: Second note.\n\nAfter.'
    expect(named(doc, 'FootnoteDefinition')).toEqual(['[^a]:\n    First note\n    goes on.', '[^b]: Second note.'])
    expect(named(doc, 'FootnoteReference')).toEqual(['[^a]', '[^b]'])
    // The same after a top-level paragraph, and an indented line still continues one.
    expect(named('Text.\n[^a]: Note.', 'FootnoteDefinition')).toEqual(['[^a]: Note.'])
    expect(named('[^a]: Note\n    [^b]: not a definition', 'FootnoteDefinition')).toHaveLength(1)
  })

  it('reads \\eqref and \\ref with their keys', () => {
    expect(named('see \\eqref{eq:flux} and \\ref{fig1}', 'EqRefLabel')).toEqual(['eq:flux', 'fig1'])
    expect(named('see \\eqref{a b}', 'EqRef')).toEqual([])
  })

  it('reads ^x^ and ~x~ as super- and subscript only when the preference is on', () => {
    expect(named('H~2~O and x^2^', 'Subscript')).toEqual(['~2~'])
    expect(named('H~2~O and x^2^', 'Superscript')).toEqual(['^2^'])
    expect(named('H~2~O and x^2^', 'Subscript', { superSubScript: false })).toEqual([])
    expect(named('H~2~O and x^2^', 'Superscript', { superSubScript: false })).toEqual([])
  })

  it('reads ~x~ as strikethrough, as the export does, when it is not subscript', () => {
    const off = { superSubScript: false }
    expect(named('x ~one~ y and ~~two~~ z, H~2~O', 'Strikethrough', off)).toEqual(['~one~', '~~two~~', '~2~'])
    // One tilde closes only one, and a tilde beside a space opens or closes nothing.
    expect(named('~a~~ b', 'Strikethrough', off)).toEqual([])
    expect(named('a ~ b ~ c', 'Strikethrough', off)).toEqual([])
    expect(named('x ~one~ y', 'Strikethrough')).toEqual([])
  })

  it('keeps GFM: tables, task items, strikethrough, bare URLs', () => {
    expect(named('| a |\n|---|\n| 1 |', 'Table')).toHaveLength(1)
    expect(named('- [x] done', 'TaskMarker')).toEqual(['[x]'])
    expect(named('~~gone~~', 'Strikethrough')).toEqual(['~~gone~~'])
    expect(named('see https://example.org now', 'URL')).toEqual(['https://example.org'])
  })
})
