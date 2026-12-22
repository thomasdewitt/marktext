// Markdown folded to what its blog page shows (src/common/blogSync/foldMarkdown.js).

import { describe, expect, it } from 'vitest'
import { foldMarkdown } from '../../src/common/blogSync/foldMarkdown'
import { PLACEHOLDER } from '../../src/common/latex/syncMatch'

// The fold with placeholders shown as ¤.
const fold = (md) => foldMarkdown(md).folded.replace(new RegExp(PLACEHOLDER, 'g'), '¤')
const kinds = (md) => [...foldMarkdown(md).placeholders.values()].map((p) => p.kind)

describe('foldMarkdown', () => {
  it('reads emphasis, headings, quotes and bullets as the words they mark', () => {
    expect(fold('# A *heading*\n\nSome **bold** and ~~struck~~ text.\n\n> quoted\n\n- one\n* two')).toBe('a heading some bold and struck text quoted one two')
  })

  it('leaves out front matter but for the title, which the page shows', () => {
    expect(fold('---\ntitle: "My Post"\ndate: 2026-12-01\nblog_html: ../x/index.html\n---\nBody.')).toBe('my post body')
    expect(fold('---  \ntitle: Spaced\n---\nBody.')).toBe('spaced body')
  })

  it('leaves out link destinations and titles, and the labels of defined references', () => {
    expect(fold('A [link](https://example.com/x "Title") and [ref link][ref].\n\n[ref]: https://example.com/r "T"')).toBe('a link and ref link')
    // An undefined label: the page shows the brackets and the label as written.
    expect(fold('[text][nowhere]')).toBe('text nowhere')
  })

  it('keeps an autolink’s URL, which the page shows', () => {
    expect(fold('See <https://thomasddewitt.com/a>.')).toBe('see https thomasddewitt com a')
  })

  it('leaves out HTML tags and comments but keeps the text between them', () => {
    expect(fold('<div class="note">\ninside\n</div>\n<!-- a\ncomment -->\n<iframe src="plots/1.html" width="100%"></iframe>\n\nAfter <kbd>key</kbd>.')).toBe('inside after key')
  })

  it('makes footnote references, images and <img> placeholders, and hides footnote labels', () => {
    expect(fold('A note[^1] and ![alt text](a.png) and <img src="b.png" width="50%">.\n\n[^1]: The note.')).toBe('a note ¤ and ¤ and ¤ the note')
    expect(kinds('x[^n] ![a](b.png) <img src="c">')).toEqual(['footnote', 'image', 'image'])
  })

  it('keeps code as written: tags and dollars in it are text, a fence’s language is not shown', () => {
    expect(fold('Use `<div>` and `$x$`.\n\n```python\nx = 1  # one\n```\n\n    indented <b>code</b>')).toBe('use div and x x 1 one indented b code b')
    // A list number in code is code.
    expect(fold('```\n1. step\n- [x] box\n```')).toBe('1 step x box')
  })

  it('hides ordered list numbers and task boxes, which the page draws', () => {
    expect(fold('1. first\n2) second\n- [x] done\n- [ ] todo')).toBe('first second done todo')
  })

  it('reads entities as the characters they stand for, and escapes as the character', () => {
    expect(fold('caf&eacute; &amp; t&#233; &mdash; \\*not\\* \\$5')).toBe('cafe te not 5')
  })

  it('folds math as TeX: commands as the symbols KaTeX draws', () => {
    expect(fold('Math $x^2 + \\alpha$ and $$E = mc^2$$ inline.')).toBe('math x2 α and e mc2 inline')
    expect(fold('$$\na^2 + b^2\n$$\n\n```math\n\\beta\n```')).toBe('a2 b2 β')
    // An escaped dollar does not open math.
    expect(fold('costs \\$5 and \\$6')).toBe('costs 5 and 6')
  })

  it('reads a $ that is not closed yet as text, as the page does', () => {
    const math = (md) => foldMarkdown(md).spans.filter((s) => s.kind === 'math').map((s) => md.slice(s.start, s.end))
    expect(math('with $F(0)=0. If we zoom such that $x = y$, then ($z$)')).toEqual(math('with F(0)=0. If we zoom such that $x = y$, then ($z$)'))
    expect(math('with $F(0)=0. If we zoom such that $x = y$, then ($z$)')).toHaveLength(2)
  })

  it('gives display math with a \\label an equation number, and an \\eqref its number', () => {
    const md = '$$\nE = mc^2 \\label{eq:1}\n$$\n\nSee $\\eqref{eq:1}$.'
    expect(fold(md)).toBe('e mc2 ¤ see ¤')
    const places = [...foldMarkdown(md).placeholders.values()]
    expect(places.map((p) => p.kind)).toEqual(['eqnum', 'ref'])
    // The equation number stands on its \label; a click on it goes to the equation.
    expect(md.slice(places[0].start, places[0].end)).toBe('\\label{eq:1}')
    expect(places[0].target).toBe(0)
  })

  it('puts fractions and scripts in the order KaTeX writes them: bottom first', () => {
    expect(fold('$\\frac{ab}{cd}$')).toBe('cdab')
    expect(fold('$x^2_i$')).toBe('xi2')
    expect(fold('$\\frac{1}{\\frac{x}{y}}$')).toBe('y x1')
    // Each folded character keeps the place it came from.
    const md = '$\\frac{ab}{cd}$'
    const f = foldMarkdown(md)
    expect(f.origin.map((o) => md[o]).join('')).toBe('cdab')
  })

  it('takes each folded letter from its own place in the note', () => {
    const md = '# Title\n\nA **bold** [link](u) `code`, café.\n\n1. item'
    const f = foldMarkdown(md)
    for (let k = 0; k < f.folded.length; k++) {
      if (f.folded[k] === ' ') continue
      expect(md[f.origin[k]].toLowerCase().normalize('NFKD')[0]).toBe(f.folded[k])
    }
  })
})
