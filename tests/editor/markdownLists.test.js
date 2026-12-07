// Editing lists: Enter continues a list, task list or quote, and on an empty
// item ends it; Backspace takes a marker away; Tab and Shift-Tab move an item
// in and out, and ordered lists renumber.

import { describe, expect, it } from 'vitest'
import { deleteMarkupBackward } from '@codemirror/lang-markdown'
import { continueList, indentListItem, outdentListItem } from '@/editor/languages/markdown/lists'
import { insertNewline } from '@/editor/languages/markdown/enter'
import { mdState, run, withCaret } from './markdownHelpers'

// The commands index.js binds to Enter and Backspace.
const enter = insertNewline
const backspace = deleteMarkupBackward

/** The text, with | at the caret, after a command run on text with | at the caret. */
const after = (command, text) => {
  const next = run(command, mdState(text))
  return next === null ? null : withCaret(next)
}

describe('Markdown layer: Enter and Backspace in lists and quotes', () => {
  it('continues a bullet list, an ordered list (renumbering the rest), a task list and a quote', () => {
    expect(after(enter, '- one|')).toBe('- one\n- |')
    expect(after(enter, '1. one|\n2. two')).toBe('1. one\n2. |\n3. two')
    expect(after(enter, '- [x] done|')).toBe('- [x] done\n- [ ] |')
    expect(after(enter, '> quoted|')).toBe('> quoted\n> |')
  })

  it('ends a list on Enter in its last, empty item, with a blank line so that the next text is a paragraph', () => {
    expect(after(enter, '- one\n- |')).toBe('- one\n\n|')
    expect(after(enter, '1. one\n2. |')).toBe('1. one\n\n|')
    expect(after(enter, '- [ ] one\n- [ ] |')).toBe('- [ ] one\n\n|')
    expect(after(enter, '> - one\n> - |')).toBe('> - one\n>\n> |')
  })

  it('moves an empty nested item out a level, and splits a list at an empty item in its middle', () => {
    expect(after(enter, '- one\n  - |')).toBe('- one\n- |')
    expect(after(enter, '1. one\n2. |\n3. three')).toBe('1. one\n\n|\n\n3. three')
  })

  it('keeps a loose list loose: a new item gets a blank line before it, as Muya writes loose items', () => {
    expect(after(enter, '- one\n\n- two|')).toBe('- one\n\n- two\n\n- |')
  })

  it('leaves Enter outside lists and quotes to the paragraph rule (markdownEnter.test.js)', () => {
    expect(after(continueList, 'plain|')).toBeNull()
  })

  it('takes the marker away on Backspace just after it, the text staying in the item above', () => {
    expect(after(backspace, '- one\n- |two')).toBe('- one\n  |two')
  })
})

describe('Markdown layer: Tab and Shift-Tab in lists', () => {
  it('moves an item under the one before it, with what it holds', () => {
    expect(after(indentListItem, '- one\n- tw|o\n  more\n  - child')).toBe('- one\n  - tw|o\n    more\n    - child')
  })

  it('lines the item up with the text of the item before, whatever its marker', () => {
    expect(after(indentListItem, '1. one\n2. tw|o')).toBe('1. one\n   1. tw|o')
    expect(after(indentListItem, '10. ten\n11. ele|ven')).toBe('10. ten\n    1. ele|ven')
    expect(after(indentListItem, '- [ ] one\n- [ ] tw|o')).toBe('- [ ] one\n  - [ ] tw|o')
  })

  it('works inside a quote', () => {
    expect(after(indentListItem, '> - one\n> - tw|o')).toBe('> - one\n>   - tw|o')
    expect(after(outdentListItem, '> - one\n>   - tw|o')).toBe('> - one\n> - tw|o')
  })

  it('does nothing to the first item of a list, but keeps Tab from indenting it', () => {
    expect(after(indentListItem, '- on|e\n- two')).toBe('- on|e\n- two')
    expect(after(indentListItem, 'plain|')).toBeNull()
  })

  it('moves an item out to its parent level, the items after it going under it', () => {
    expect(after(outdentListItem, '- one\n  - tw|o\n    more\n  - three')).toBe('- one\n- tw|o\n  more\n  - three')
    expect(after(outdentListItem, '- on|e')).toBe('- on|e')
    expect(after(outdentListItem, 'plain|')).toBeNull()
  })

  it('renumbers the ordered lists an item leaves and joins', () => {
    expect(after(indentListItem, '1. one\n2. tw|o\n3. three')).toBe('1. one\n   1. tw|o\n2. three')
    expect(after(outdentListItem, '1. one\n   1. tw|o\n2. three')).toBe('1. one\n2. tw|o\n3. three')
    // The items left behind start again from 1.
    expect(after(outdentListItem, '1. one\n   1. tw|o\n   2. three')).toBe('1. one\n2. tw|o\n   1. three')
    // Joining a nested list at its end.
    expect(after(indentListItem, '1. one\n   1. a\n2. tw|o')).toBe('1. one\n   1. a\n   2. tw|o')
  })

  it('keeps a list numbered 1. 1. 1. that way', () => {
    expect(after(indentListItem, '1. one\n1. tw|o\n1. three')).toBe('1. one\n   1. tw|o\n1. three')
    expect(after(outdentListItem, '1. one\n   1. tw|o\n1. three\n1. four')).toBe('1. one\n1. tw|o\n1. three\n1. four')
  })

  it('makes one undo step', () => {
    const state = mdState('1. one\n2. tw|o\n3. three')
    let transactions = 0
    indentListItem({ state, dispatch: () => transactions++ })
    expect(transactions).toBe(1)
  })
})
