// Enter starts a new paragraph and Shift+Enter breaks the line, as in Muya;
// lists and quotes go on as before (markdownLists.test.js).

import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { markdown } from '@/editor/languages/markdown'
import { insertNewline, insertSoftBreak } from '@/editor/languages/markdown/enter'
import { mdState, parsed, run, withCaret } from './markdownHelpers'

/** The text after a command, | at the caret; « marks the anchor of a selection in the text given. */
const after = (command, text) => {
  const anchor = text.indexOf('«')
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  const state = anchor >= 0 ? mdState(plain.replace('|', ''), { caret: [anchor, head], bar: false }) : mdState(text)
  const next = run(command, state)
  return next === null ? null : withCaret(next)
}
const enter = (text) => after(insertNewline, text)
const shiftEnter = (text) => after(insertSoftBreak, text)

describe('Markdown layer: Enter', () => {
  it('starts a new paragraph after a blank line, at the end of a paragraph or in it', () => {
    expect(enter('alpha|')).toBe('alpha\n\n|')
    expect(enter('alpha| beta\n\ngamma')).toBe('alpha\n\n| beta\n\ngamma')
    expect(enter('one\ntw|o\nthree')).toBe('one\ntw\n\n|o\nthree')
  })

  it('replaces a selection', () => {
    expect(enter('al«ph|a')).toBe('al\n\n|a')
  })

  it('adds one line break where nothing is before the caret on its line, so blank lines do not pile up', () => {
    expect(enter('a\n\n|')).toBe('a\n\n\n|')
    expect(enter('a\n\n|b')).toBe('a\n\n\n|b')
    // The start of the second line of a paragraph: the paragraph splits with one blank line.
    expect(enter('one\n|two')).toBe('one\n\n|two')
    expect(enter('|')).toBe('\n|')
  })

  it('moves a heading down when the caret is at the start of its text', () => {
    expect(enter('# |Title here\n\ngamma')).toBe('\n# |Title here\n\ngamma')
    expect(enter('|## Title')).toBe('\n|## Title')
  })

  it('makes the rest of a heading a heading of the same level', () => {
    expect(enter('# Title| here\n\ngamma')).toBe('# Title\n\n# |here\n\ngamma')
    expect(enter('### a b|c')).toBe('### a b\n\n### |c')
  })

  it('starts a paragraph after a heading, its closing #s staying', () => {
    expect(enter('## Title|')).toBe('## Title\n\n|')
    expect(enter('## Title| ##\nnext')).toBe('## Title ##\n\n|\nnext')
  })

  it('goes on with lists and quotes as before', () => {
    expect(enter('- one|')).toBe('- one\n- |')
    expect(enter('> quoted|')).toBe('> quoted\n> |')
    expect(enter('- one\n- |')).toBe('- one\n\n|')
  })

  it('leaves code, math, tables and other source to the editor', () => {
    expect(enter('```\nco|de\n```')).toBeNull()
    expect(enter('$$\nx|\n$$')).toBeNull()
    expect(enter('| a | b |\n| --- | --- |\n| c| | d |')).toBeNull()
    expect(enter('---\ntitle: x|\n---\n')).toBeNull()
    expect(enter('Title|\n=====')).toBeNull()
  })

  it('starts a new paragraph after HTML, which is edited as paragraphs of its source, as in Muya', () => {
    expect(enter('<div>|')).toBe('<div>\n\n|')
    expect(enter('<iframe src="a.html"></iframe>|\nnext')).toBe('<iframe src="a.html"></iframe>\n\n|\nnext')
    expect(enter('<div>\n|')).toBe('<div>\n\n|')
  })

  it('inside a format, closes it before the break and opens it again after it, as Muya did', () => {
    expect(enter('some **bo|ld text** here')).toBe('some **bo**\n\n**|ld text** here')
    expect(enter('some _it|al_ here')).toBe('some _it_\n\n_|al_ here')
    expect(enter('some ~~str|uck~~ here')).toBe('some ~~str~~\n\n~~|uck~~ here')
    expect(enter('some `co|de` here')).toBe('some `co`\n\n`|de` here')
    expect(enter('some <u>und|er</u> here')).toBe('some <u>und</u>\n\n<u>|er</u> here')
    expect(enter('see [li|nk text](http://a.b) here')).toBe('see [li](http://a.b)\n\n[|nk text](http://a.b) here')
    expect(enter('some $a|+b$ here')).toBe('some $a$\n\n$|+b$ here')
    expect(enter('a ***bo|ld*** b')).toBe('a ***bo***\n\n***|ld*** b')
    expect(enter('a **x *y* z|w** b')).toBe('a **x *y* z**\n\n**|w** b')
  })

  it('keeps formats on both sides in list items, tasks and headings', () => {
    expect(enter('- some **bo|ld text** here')).toBe('- some **bo**\n- **|ld text** here')
    expect(enter('- [ ] some **bo|ld** here')).toBe('- [ ] some **bo**\n- [ ] **|ld** here')
    expect(enter('## head $x^2$ and **bo|ld text** words')).toBe('## head $x^2$ and **bo**\n\n## **|ld text** words')
  })

  it('takes the spaces at a break inside a format away, keeping the marks against the words', () => {
    expect(enter('some **bold| text** here')).toBe('some **bold**\n\n**|text** here')
    expect(enter('some **bold |text** here')).toBe('some **bold**\n\n**|text** here')
  })

  it('breaks outside a format at the start or end of its text, and after an image, never in it', () => {
    expect(enter('some **bold|** here')).toBe('some **bold**\n\n| here')
    expect(enter('some **|bold** here')).toBe('some \n\n|**bold** here')
    expect(enter('see ![al|t](a.png) here')).toBe('see ![alt](a.png)\n\n| here')
    expect(enter('a ***bold*|** b')).toBe('a ***bold***\n\n| b')
  })

  it('breaks at the caret after a run of $, which opens no formula', () => {
    expect(enter('$$$$|are from liquid $q_l$ and ice $q_i$')).toBe('$$$$\n\n|are from liquid $q_l$ and ice $q_i$')
  })

  it('leaves Enter in a table cell, and with a selection, to the rules without formats', () => {
    expect(enter('| a | b |\n| --- | --- |\n| **c|d** | e |')).toBeNull()
    expect(enter('some **«bo|ld** here')).toBe('some **\n\n|ld** here')
  })

  it('breaks each of several carets', () => {
    const state = parsed(
      EditorState.create({
        doc: 'ab\n\ncd',
        selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(5)]),
        extensions: [markdown(), EditorState.allowMultipleSelections.of(true)]
      })
    )
    const next = run(insertNewline, state)
    expect(next.doc.toString()).toBe('a\n\nb\n\nc\n\nd')
    expect(next.selection.ranges.map((range) => range.head)).toEqual([3, 9])
  })
})

describe('Markdown layer: Shift+Enter', () => {
  it('breaks the line inside the paragraph', () => {
    expect(shiftEnter('alpha| beta')).toBe('alpha\n| beta')
    expect(shiftEnter('# Ti|tle')).toBe('# Ti\n|tle')
  })

  it('starts the new line inside the same quote and list item', () => {
    expect(shiftEnter('- one|')).toBe('- one\n  |')
    expect(shiftEnter('1. one|')).toBe('1. one\n   |')
    expect(shiftEnter('> - [ ] one|')).toBe('> - [ ] one\n>   |')
    expect(shiftEnter('  more| text')).toBe('  more\n  | text')
  })
})
