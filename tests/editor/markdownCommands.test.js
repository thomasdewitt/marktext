// The Format and Paragraph menu commands edit the source the way Muya did,
// writing what Muya's export writes.

import { describe, expect, it } from 'vitest'
import { activeFormats, activeParagraphs, commands } from '@/editor/languages/markdown'
import { mdState, run, withCaret } from './markdownHelpers'

/**
 * The text after a command, with | at the caret (and « at the anchor of a
 * selection). In the text given, | marks the caret, or «…| a selection.
 * null when the command did not apply.
 */
const after = (command, text) => {
  const anchor = text.indexOf('«')
  let state
  if (anchor >= 0) {
    const plain = text.replace('«', '')
    const head = plain.indexOf('|')
    state = mdState(plain.replace('|', ''), { caret: [anchor, head], bar: false })
  } else {
    state = mdState(text)
  }
  const next = run(command, state)
  return next === null ? null : withCaret(next)
}

const formatsAt = (text) => {
  const anchor = text.indexOf('«')
  if (anchor < 0) return activeFormats(mdState(text))
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  return activeFormats(mdState(plain.replace('|', ''), { caret: [anchor, head], bar: false }))
}

describe('Markdown layer: inline formats', () => {
  it('wraps a selection, writing what Muya writes', () => {
    expect(after(commands.strong, 'a «bold| b')).toBe('a **«bold|** b')
    expect(after(commands.emphasis, 'a «it| b')).toBe('a *«it|* b')
    expect(after(commands.underline, 'a «u| b')).toBe('a <u>«u|</u> b')
    expect(after(commands.inlineCode, 'a «c| b')).toBe('a `«c|` b')
    expect(after(commands.inlineMath, 'a «x^2| b')).toBe('a $«x^2|$ b')
    expect(after(commands.strikethrough, 'a «s| b')).toBe('a ~~«s|~~ b')
    expect(after(commands.highlight, 'a «h| b')).toBe('a <mark>«h|</mark> b')
    expect(after(commands.superscript, 'x«2| b')).toBe('x<sup>«2|</sup> b')
    expect(after(commands.subscript, 'H«2|O')).toBe('H<sub>«2|</sub>O')
  })

  it('leaves the spaces at the ends of a selection outside the markers', () => {
    expect(after(commands.strong, 'a« bold |b')).toBe('a **«bold|** b')
  })

  it('removes a format from text that has it, selected or holding the caret', () => {
    expect(after(commands.strong, 'a **«bold|** b')).toBe('a «bold| b')
    expect(after(commands.strong, 'a «**bold**| b')).toBe('a «bold| b')
    expect(after(commands.strong, 'a **bo|ld** b')).toBe('a bo|ld b')
    expect(after(commands.underline, 'a <u>u|n</u> b')).toBe('a u|n b')
    expect(after(commands.superscript, 'x^2|^ b')).toBe('x2| b')
  })

  it('takes in the same format where it overlaps the selection, rather than doubling it', () => {
    expect(after(commands.strong, '«a **b** c|')).toBe('**«a b c|**')
    expect(after(commands.strong, '**a «b** c|')).toBe('**«a b c|**')
  })

  it('acts on the word at the caret, or inserts the pair with the caret inside', () => {
    expect(after(commands.strong, 'a bo|ld b')).toBe('a **bo|ld** b')
    expect(after(commands.emphasis, 'a | b')).toBe('a *|* b')
    expect(after(commands.underline, '|')).toBe('<u>|</u>')
  })

  it('makes a link or an image around the text, the caret waiting for the URL', () => {
    expect(after(commands.link, 'see «the paper| now')).toBe('see [the paper](|) now')
    expect(after(commands.link, 'see pa|per now')).toBe('see [paper](|) now')
    expect(after(commands.link, 'see | now')).toBe('see [|]() now')
    expect(after(commands.image, '«alt|')).toBe('![alt](|)')
  })

  it('on a link, Link selects its target, which is then on screen; Link on a selection in a link takes the link away', () => {
    expect(after(commands.link, 'see [the pa|per](https://x.org) now')).toBe('see [the paper](«https://x.org|) now')
    expect(after(commands.link, 'see [the paper](https://x|.org "T") now')).toBe('see [the paper](«https://x.org| "T") now')
    expect(after(commands.link, 'see [te|xt][Label] now\n\n[label]: https://x.org')).toBe('see [text][«Label|] now\n\n[label]: https://x.org')
    expect(after(commands.link, 'see [te|xt][] now')).toBe('see [text][|] now')
    expect(after(commands.link, 'see [te|xt]() now')).toBe('see [text](|) now')
    // [text] is its own label.
    expect(after(commands.link, 'see [te|xt] now')).toBe('see [«text|] now')
    // Pressed twice, the link goes and its text stays.
    expect(after(commands.link, 'see [the paper](«https://x.org|) now')).toBe('see the paper| now')
    expect(after(commands.link, 'see [the «pa|per](https://x.org) now')).toBe('see the «pa|per now')
  })

  it('does not format inside code or math blocks', () => {
    expect(after(commands.strong, '```\nco|de\n```')).toBeNull()
    expect(after(commands.strong, '$$\nx|\n$$')).toBeNull()
  })

  it('formats the part of each block a selection crosses, and takes the format off again, as Muya did', () => {
    const text = 'The quick «brown fox.\n\nSecond **bold** para.\n\nThird|.'
    const on = after(commands.emphasis, text)
    expect(on).toBe('The quick *«brown fox.*\n\n*Second **bold** para.*\n\n*Third|*.')
    expect(after(commands.emphasis, on)).toBe('The quick «brown fox.\n\nSecond **bold** para.\n\nThird|.')
  })

  it('across blocks, formats what is not yet formatted, passing over code, and keeps list items and headings whole', () => {
    expect(after(commands.strong, '«a\n\n**b**\n\nc|')).toBe('**«a**\n\n**b**\n\n**c|**')
    expect(after(commands.strong, '«a\n\n```\ncode\n```\n\nc|')).toBe('**«a**\n\n```\ncode\n```\n\n**c|**')
    expect(after(commands.emphasis, '- «one\n- [ ] two\n## three|')).toBe('- *«one*\n- [ ] *two*\n## *three|*')
    expect(after(commands.emphasis, '# «One ##\n\nTwo\n===\n\n> three\n>\n> four|')).toBe(
      '# *«One* ##\n\n*Two*\n===\n\n> *three*\n>\n> *four|*'
    )
    expect(after(commands.link, '«a\n\nb|')).toBeNull()
    // A rule is no text to format.
    expect(after(commands.strong, '«\n\n---\n\n|')).toBeNull()
  })

  it('clears every format but images from the selection, or from around the caret', () => {
    expect(after(commands.clearFormat, '«**a** *b* <u>c</u> [d](x) ![e](y.png)|')).toBe('«a b c d ![e](y.png)|')
    expect(after(commands.clearFormat, '***a|b*** c')).toBe('a|b c')
    expect(after(commands.clearFormat, 'plain| text')).toBeNull()
    expect(after(commands.clearFormat, '«*a*\n\n**b** c|')).toBe('«a\n\nb c|')
  })

  it('reports the formats on at the selection', () => {
    expect(formatsAt('a **b *c|* d** e')).toEqual(['strong', 'emphasis'])
    expect(formatsAt('a <mark>«b|</mark>')).toEqual(['highlight'])
    expect(formatsAt('[a «`b`|](x)')).toEqual(['inlineCode', 'link'])
    expect(formatsAt('a b|')).toEqual([])
    expect(formatsAt('```\nco|de\n```')).toEqual([])
  })
})

describe('Markdown layer: paragraph commands', () => {
  it('makes a paragraph a heading, a heading another level, and a heading a paragraph', () => {
    expect(after(commands.heading2, 'Some te|xt')).toBe('## Some te|xt')
    expect(after(commands.heading1, '### Ti|tle')).toBe('# Ti|tle')
    expect(after(commands.paragraph, '## Ti|tle ##')).toBe('Ti|tle')
    expect(after(commands.heading2, '## Ti|tle')).toBeNull()
    expect(after(commands.paragraph, 'plain|')).toBeNull()
  })

  it('joins the lines of a paragraph into its heading, and turns an underlined heading into a # one', () => {
    expect(after(commands.heading1, 'one\ntw|o')).toBe('# one tw|o')
    expect(after(commands.heading3, 'Ti|tle\n=====')).toBe('### Ti|tle')
    expect(after(commands.paragraph, 'Ti|tle\n-----')).toBe('Ti|tle')
  })

  it('promotes and demotes headings as Muya does, through paragraph and level 6', () => {
    expect(after(commands.promoteHeading, '### a|')).toBe('## a|')
    expect(after(commands.promoteHeading, '# a|')).toBeNull()
    expect(after(commands.promoteHeading, 'a|')).toBe('###### a|')
    expect(after(commands.demoteHeading, '###### a|')).toBe('a|')
    expect(after(commands.demoteHeading, 'a|')).toBeNull()
  })

  it('starts a heading on a blank line, and keeps a heading in a quote or a list item there', () => {
    expect(after(commands.heading2, 'a\n\n|')).toBe('a\n\n## |')
    expect(after(commands.heading1, '> quo|te')).toBe('> # quo|te')
    expect(after(commands.heading1, '- ite|m')).toBe('- # ite|m')
  })

  it('makes paragraphs a list, one item each, and a list paragraphs again', () => {
    expect(after(commands.bulletList, 'on|e')).toBe('- on|e')
    expect(after(commands.orderedList, '«one\n\ntwo|')).toBe('1. «one\n\n2. two|')
    expect(after(commands.taskList, 'one\nmo|re')).toBe('- [ ] one\n  mo|re')
    expect(after(commands.bulletList, '- one\n- tw|o')).toBe('one\n\ntw|o')
    expect(after(commands.taskList, '- [ ] one\n- [x] tw|o')).toBe('one\n\ntw|o')
  })

  it('changes a list of another kind, keeping what each item holds inside it', () => {
    expect(after(commands.orderedList, '- one\n- tw|o\n  - sub')).toBe('1. one\n2. tw|o\n   - sub')
    expect(after(commands.bulletList, '1. one\n2. tw|o\n   more')).toBe('- one\n- tw|o\n  more')
    expect(after(commands.taskList, '- one\n- tw|o')).toBe('- [ ] one\n- [ ] tw|o')
    expect(after(commands.bulletList, '- [x] one\n- [ ] tw|o')).toBe('- one\n- tw|o')
  })

  it('starts a list on a blank line', () => {
    expect(after(commands.orderedList, 'a\n\n|')).toBe('a\n\n1. |')
  })

  it('quotes the blocks at the selection, and unquotes a quote', () => {
    expect(after(commands.quote, 'on|e')).toBe('> on|e')
    expect(after(commands.quote, '«one\n\ntwo|')).toBe('> «one\n>\n> two|')
    expect(after(commands.quote, '> one\n> tw|o')).toBe('one\ntw|o')
    // The inner of two quotes.
    expect(after(commands.quote, '> a\n>\n> > b|\n> > c')).toBe('> a\n>\n> b|\n> c')
  })

  it('fences the blocks at the selection as code or display math, and takes the fences away', () => {
    expect(after(commands.codeFence, 'let x| = 1')).toBe('```\nlet x| = 1\n```')
    expect(after(commands.codeFence, 'a\n\n|')).toBe('a\n\n```\n|\n```')
    expect(after(commands.codeFence, '```js\nlet x| = 1\n```')).toBe('let x| = 1')
    expect(after(commands.mathBlock, 'E = m|c^2')).toBe('$$\nE = m|c^2\n$$')
    expect(after(commands.mathBlock, '$$\nE = m|c^2\n$$\nafter')).toBe('E = m|c^2\nafter')
    expect(after(commands.codeFence, '> quo|te')).toBe('> ```\n> quo|te\n> ```')
  })

  it('inserts a 2×2 table below the paragraph, apart from it, the caret in the first cell', () => {
    // (The | after "| " is the caret.)
    expect(after(commands.table, 'Te|xt')).toBe('Text\n\n| | |  |\n| --- | --- |\n|  |  |')
    expect(after(commands.table, '> quo|te\n> more')).toBe('> quote\n> more\n>\n> | | |  |\n> | --- | --- |\n> |  |  |')
  })

  it('inserts a rule below the paragraph, or on a blank line, kept apart from the text around it', () => {
    expect(after(commands.horizontalRule, 'one|\ntwo\n\nthree')).toBe('one\ntwo\n\n---|\n\nthree')
    expect(after(commands.horizontalRule, 'one\n|\ntwo')).toBe('one\n\n---|\n\ntwo')
    expect(after(commands.horizontalRule, '|')).toBe('---|')
  })

  it('makes a list loose, a blank line between its items, and tight again', () => {
    expect(after(commands.looseListItem, '- one\n- tw|o\n- three')).toBe('- one\n\n- tw|o\n\n- three')
    expect(after(commands.looseListItem, '- one\n\n- tw|o\n\n\n- three')).toBe('- one\n- tw|o\n- three')
    // Only the list at the caret, whatever its items hold; in a quote, the blank lines keep the >.
    expect(after(commands.looseListItem, '- a\n  - x|\n  - y\n- b')).toBe('- a\n  - x|\n\n  - y\n- b')
    expect(after(commands.looseListItem, '> 1. on|e\n> 2. two')).toBe('> 1. on|e\n>\n> 2. two')
    expect(after(commands.looseListItem, '> 1. on|e\n>\n> 2. two')).toBe('> 1. on|e\n> 2. two')
    expect(after(commands.looseListItem, '- on|ly')).toBeNull()
    expect(after(commands.looseListItem, 'not a lis|t')).toBeNull()
  })

  it('makes an HTML block of the paragraph, as Muya did', () => {
    expect(after(commands.htmlBlock, 'some te|xt\nmore')).toBe('<div>\nsome text|\nmore\n</div>')
    expect(after(commands.htmlBlock, '<span class="x">Sum|mary text')).toBe('<span class="x">\nSummary text|\n</span>')
    // A line that starts an HTML block already is one.
    expect(after(commands.htmlBlock, '<details>Sum|mary text')).toBeNull()
    expect(after(commands.htmlBlock, 'a\n\n|')).toBe('a\n\n<div>\n|\n</div>')
    expect(after(commands.htmlBlock, '> quo|te')).toBe('> <div>\n> quote|\n> </div>')
    // Already a whole element, or code: left alone.
    expect(after(commands.htmlBlock, '<span>a|</span> b')).toBeNull()
    expect(after(commands.htmlBlock, '```\nco|de\n```')).toBeNull()
  })

  it('adds front matter at the top, once', () => {
    expect(after(commands.frontMatter, '# Ti|tle')).toBe('---\n|\n---\n# Title')
    expect(after(commands.frontMatter, '---\na: 1\n---\n# Ti|tle')).toBeNull()
  })
})

describe('Markdown layer: what the caret is in, for the Paragraph menu', () => {
  const at = (text) => activeParagraphs(mdState(text))

  it('names the block: a heading of its level, a paragraph, or a block of source', () => {
    expect(at('## Ti|tle')).toEqual(['heading2'])
    expect(at('Title|\n===')).toEqual(['heading1'])
    expect(at('some |text')).toEqual(['paragraph'])
    expect(at('```\nco|de\n```')).toEqual(['codeFence'])
    expect(at('$$\nx|\n$$')).toEqual(['mathBlock'])
    expect(at('<div>|</div>')).toEqual(['htmlBlock'])
    expect(at('| a | b |\n| --- | --- |\n| c| | d |')).toEqual(['table'])
    expect(at('a\n\n--|-')).toEqual(['horizontalRule'])
    expect(at('---\ntitle: x|\n---\n\ntext')).toEqual(['frontMatter'])
    expect(at('a\n\n|\n\nb')).toEqual([])
  })

  it('adds the innermost list, loose when it is, and a quote around it all', () => {
    expect(at('- o|ne\n- two')).toEqual(['paragraph', 'bulletList'])
    expect(at('1. one\n\n2. tw|o')).toEqual(['paragraph', 'orderedList', 'looseListItem'])
    expect(at('- [ ] ta|sk\n- [x] done')).toEqual(['paragraph', 'taskList'])
    expect(at('1. one\n   - su|b')).toEqual(['paragraph', 'bulletList'])
    expect(at('> - quo|ted')).toEqual(['paragraph', 'bulletList', 'quote'])
    expect(at('> - one\n>\n> - tw|o')).toEqual(['paragraph', 'bulletList', 'looseListItem', 'quote'])
    expect(at('> ## he|ad')).toEqual(['heading2', 'quote'])
  })
})
