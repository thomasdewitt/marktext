// How the Markdown layer draws a document: markup dimmed (and hidden where
// the selection is not: markdownHiddenMarks.test.js); formats on their text;
// formulas and task boxes as widgets while the selection is away; code, math,
// tables, HTML and front matter as source lines.

import { describe, expect, it } from 'vitest'
import { decorations } from '@/editor/languages/markdown'
import { decorated, linesWith, marked, mdState } from './markdownHelpers'

describe('Markdown layer: decorations', () => {
  it('sizes headings by level, # dimmed inside, levels 5 and 6 as 4', () => {
    const state = mdState('# One\n\n## Two *em*\n\n### Three\n\n#### Four\n\n###### Six\n\nSetext\n---', { caret: 0 })
    expect(marked(state, 'mt-h1')).toEqual(['# One'])
    expect(marked(state, 'mt-h2')).toEqual(['## Two *em*', 'Setext\n---'])
    expect(marked(state, 'mt-h3')).toEqual(['### Three'])
    expect(marked(state, 'mt-h4')).toEqual(['#### Four', '###### Six'])
    expect(marked(state, 'mt-syntax')).toEqual(['#', '##', '*', '*', '###', '####', '######', '---'])
    expect(marked(state, 'mt-em')).toEqual(['*em*'])
  })

  it('styles emphasis, strong, strikethrough and code, and dims their marks', () => {
    const state = mdState('A *b* **c** ~~d~~ `e` _f_ __g__', { caret: 0 })
    expect(marked(state, 'mt-em')).toEqual(['*b*', '_f_'])
    expect(marked(state, 'mt-strong')).toEqual(['**c**', '__g__'])
    expect(marked(state, 'mt-strike')).toEqual(['~~d~~'])
    expect(marked(state, 'mt-mono')).toEqual(['`e`'])
    expect(marked(state, 'mt-syntax')).toEqual(['*', '*', '**', '**', '~~', '~~', '`', '`', '_', '_', '__', '__'])
  })

  it('leaves link text plain and dims the brackets, URL and title', () => {
    const state = mdState('See [the paper](https://x.org/p "Title") and [ref][r].\n\n[r]: https://r.org', { caret: 0 })
    expect(marked(state, 'mt-syntax')).toEqual(['[', ']', '(', 'https://x.org/p', '"Title"', ')', '[', ']', '[r]', '[r]', ':', 'https://r.org'])
  })

  it('leaves bare URLs plain and dims only the brackets of <autolinks>', () => {
    const state = mdState('Bare https://x.org and <https://y.org>.', { caret: 0 })
    expect(marked(state, 'mt-syntax')).toEqual(['<', '>'])
  })

  it('styles the text between the HTML tags Muya writes, and dims the tags', () => {
    const state = mdState('<u>under</u> <mark>high</mark> H<sub>2</sub>O x<sup>2</sup> <span>s</span> <u>open', { caret: 0 })
    expect(marked(state, 'mt-underline')).toEqual(['under'])
    expect(marked(state, 'mt-highlight')).toEqual(['high'])
    expect(marked(state, 'mt-sub')).toEqual(['2'])
    expect(marked(state, 'mt-sup')).toEqual(['2'])
    // Every tag is markup, paired or not.
    expect(marked(state, 'mt-syntax')).toEqual(['<u>', '</u>', '<mark>', '</mark>', '<sub>', '</sub>', '<sup>', '</sup>', '<span>', '</span>', '<u>'])
  })

  it('pairs nested and repeated tags, and only within one block', () => {
    const state = mdState('<u>a <u>b</u> c</u>\n\n<mark>d\n\ne</mark>', { caret: 0 })
    expect(marked(state, 'mt-underline')).toEqual(['a <u>b</u> c', 'b'])
    expect(marked(state, 'mt-highlight')).toEqual([])
  })

  it('styles ^x^ and ~x~ as super- and subscript, unless the preference is off', () => {
    expect(marked(mdState('x^2^ H~2~O', { caret: 0 }), 'mt-sup')).toEqual(['^2^'])
    expect(marked(mdState('x^2^ H~2~O', { caret: 0 }), 'mt-sub')).toEqual(['~2~'])
    expect(marked(mdState('x^2^ H~2~O', { caret: 0, superSubScript: false }), 'mt-sup')).toEqual([])
  })

  it('renders inline math while the caret is away, and shows its source when the caret touches it', () => {
    const away = mdState('Flux $\\varepsilon$ here.', { caret: 0 })
    expect(decorated(away)).toEqual([['$\\varepsilon$', 'widget \\varepsilon']])
    const touching = mdState('Flux $\\varepsilon$ here.', { caret: 5 })
    expect(decorated(touching)).toEqual([['$', 'mt-syntax'], ['\\varepsilon', 'mt-tex'], ['$', 'mt-syntax']])
  })

  it('keeps a formula and a task box rendered under a selection that passes over them, and shows the source where an end of it is', () => {
    const doc = '- [ ] Flux $\\varepsilon$ here.'
    const over = mdState(doc, { caret: [0, doc.length] })
    expect(decorated(over).map(([, what]) => what)).toEqual(['mt-syntax', 'task', 'widget \\varepsilon'])
    const endIn = mdState(doc, { caret: [0, doc.indexOf('vareps')] })
    expect(marked(endIn, 'mt-tex')).toEqual(['\\varepsilon'])
    // The anchor is beside the list marker, not the box, which stays a checkbox.
    expect(decorated(endIn).map(([, what]) => what)).toEqual(['mt-syntax', 'task', 'mt-syntax', 'mt-tex', 'mt-syntax'])
  })

  it('keeps as source a formula KaTeX cannot render, one across a line break, and $$…$$ in a paragraph', () => {
    expect(marked(mdState('a $\\frac{1$ b', { caret: 0 }), 'mt-tex')).toEqual(['\\frac{1'])
    expect(marked(mdState('a $x\ny$ b', { caret: 0 }), 'mt-tex')).toEqual(['x\ny'])
    expect(marked(mdState('a $$x+y$$ b', { caret: 0 }), 'mt-tex')).toEqual(['x+y'])
  })

  it('shows footnote and equation references as chips', () => {
    const state = mdState('Text[^1] and \\eqref{flux}.\n\n[^1]: The note.', { caret: 0 })
    expect(marked(state, 'mt-chip')).toEqual(['1', 'flux', '1'])
    expect(marked(state, 'mt-syntax')).toEqual(['[^', ']', '\\eqref{', '}', '[^', ']:'])
  })

  it('marks a footnote whose reference and definition do not match, saying how', () => {
    const doc = 'A[^ok] B[^lost] C[^twice].\n\n[^ok]: Fine.\n[^unused]: Nobody points here.\n\n[^twice]: One.\n\n[^twice]: Two.\n\n```\n[^code]\n```'
    const state = mdState(doc, { caret: 0 })
    const unmatched = decorations(state, 0, doc.length)
      .filter((spec) => spec.class === 'mt-chip mt-unmatched')
      .sort((a, b) => a.from - b.from)
      .map((spec) => [state.sliceDoc(spec.from, spec.to), spec.title])
    expect(unmatched).toEqual([
      ['lost', 'This footnote has no text: no [^lost]: defines it.'],
      ['unused', 'Nothing refers to this footnote: no [^unused] in the text.'],
      ['twice', '[^twice]: is defined 2 times; the export uses only one.'],
      ['twice', '[^twice]: is defined 2 times; the export uses only one.']
    ])
    // A matched footnote is a plain chip; [^code] inside code is not a footnote.
    expect(marked(state, 'mt-chip')).toEqual(['ok', 'twice', 'ok'])
  })

  it('counts a reference inside another footnote, and matches labels exactly, as the export does', () => {
    const doc = 'A[^a].\n\n[^a]: See also[^b].\n\n[^b]: More.\n\nC[^Case].\n\n[^case]: Lower.'
    const state = mdState(doc, { caret: 0 })
    const unmatched = decorations(state, 0, doc.length).filter((spec) => spec.class === 'mt-chip mt-unmatched')
    expect(unmatched.map((spec) => state.sliceDoc(spec.from, spec.to)).sort()).toEqual(['Case', 'case'])
  })

  it('draws task boxes as checkboxes, except where the caret touches one', () => {
    const doc = '- [ ] to do\n- [x] done'
    expect(decorated(mdState(doc, { caret: 0 }))).toEqual([['-', 'mt-syntax'], ['[ ]', 'task'], ['-', 'mt-syntax'], ['[x]', 'task done']])
    expect(decorated(mdState(doc, { caret: 5 }))).toEqual([['-', 'mt-syntax'], ['[ ]', 'mt-syntax'], ['-', 'mt-syntax'], ['[x]', 'task done']])
  })

  it('dims list markers and quote marks, with a rule beside every line of a quote', () => {
    const state = mdState('> quote\n> > nested\nlazy\n\n- a\n  1. b', { caret: 0 })
    expect(linesWith(state, 'mt-quote')).toEqual([1, 2, 3])
    expect(marked(state, 'mt-syntax')).toEqual(['>', '>', '>', '-', '1.'])
  })

  it('draws a horizontal rule line, its --- dimmed', () => {
    const state = mdState('a\n\n---\n\nb', { caret: 0 })
    expect(linesWith(state, 'mt-hr')).toEqual([3])
    expect(marked(state, 'mt-syntax')).toEqual(['---'])
  })

  it('shows code, display math, tables, HTML blocks and front matter as source lines, and looks no further into them', () => {
    const doc = [
      '---', 'title: t', '---', // 1-3
      '',
      '```js', 'let *x* = 1', '```', // 5-7
      '',
      '    indented *code*', // 9
      '',
      '$$', 'E = mc^2', '$$', // 11-13
      '',
      '| *a* | b |', '|---|---|', '| 1 | 2 |', // 15-17
      '',
      '<div>', '*html*', '</div>', // 19-21
      '',
      'Prose *here*.' // 23
    ].join('\n')
    const state = mdState(doc, { caret: doc.length })
    expect(linesWith(state, 'mt-source')).toEqual([1, 2, 3, 5, 6, 7, 9, 11, 12, 13, 15, 16, 17, 19, 20, 21])
    expect(marked(state, 'mt-em')).toEqual(['*here*'])
  })

  it('decorates a part of the document exactly as the whole, cut to the lines it touches', () => {
    const doc = 'Para <u>one\nstill</u> **one**\n\n> quote\n> more *x\n> y*\n\n```\ncode\n```\n\n- [ ] task\n- b'
    const state = mdState(doc, { caret: 0 })
    const all = decorations(state, 0, doc.length)
    for (let line = 1; line <= state.doc.lines; line++) {
      const { from, to } = state.doc.line(line)
      const part = decorations(state, from, to)
      const expected = all
        .filter((spec) => (spec.line ? spec.from === from : spec.from < to && spec.to > from) || (spec.from === from && spec.to === from))
        .map((spec) => (spec.class ? { ...spec, from: Math.max(spec.from, from), to: Math.min(spec.to, to) } : spec))
      const key = (spec) => `${spec.from} ${spec.to} ${spec.class ?? spec.line ?? (spec.hide ? 'hidden' : spec.widget.constructor.name)}`
      expect(part.map(key).sort(), `line ${line}`).toEqual(expected.map(key).sort())
    }
  })

  it('draws the blank line after text as a small gap, not further ones, nor in code, nor under the caret', () => {
    const text = 'One\n\nTwo\n\n\nThree\n\n```\ncode\n\nmore\n```\n\nEnd\n\n'
    expect(linesWith(mdState(text, { caret: 0 }), 'mt-gap')).toEqual([2, 4, 7, 13, 15])
    // The caret on a gap shows it as a full line, to type on.
    expect(linesWith(mdState(text, { caret: text.indexOf('Two') - 1 }), 'mt-gap')).toEqual([4, 7, 13, 15])
    // A selection across paragraphs leaves the gaps alone.
    expect(linesWith(mdState(text, { caret: [0, text.indexOf('End')], bar: false }), 'mt-gap')).toEqual([2, 4, 7, 13, 15])
  })
})
