// Copy as Markdown and Paste as Plain Text: the source, as it is.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { copyAsMarkdown, pasteAsPlainText, selectedText } from '@/editor/selectionClipboard'
import { withCaret } from './markdownHelpers'

let clipboard
beforeEach(() => {
  clipboard = { text: 'old' }
  globalThis.window = {
    electron: { clipboard: { writeText: (text) => (clipboard.text = text), readText: async () => clipboard.text } }
  }
})
afterEach(() => {
  delete globalThis.window
})

const viewOf = (doc, ranges) => ({
  state: EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
    extensions: EditorState.allowMultipleSelections.of(true)
  }),
  dispatch(...specs) {
    this.state = this.state.update(...specs).state
  },
  focus() {}
})

describe('Copy as Markdown', () => {
  it('copies the selected source, several ranges one per line', () => {
    const view = viewOf('a **b** c\n$x$ d', [[2, 7], [10, 13]])
    expect(selectedText(view.state)).toBe('**b**\n$x$')
    expect(copyAsMarkdown(view)).toBe('**b**\n$x$')
    expect(clipboard.text).toBe('**b**\n$x$')
  })

  it('leaves the clipboard alone when nothing is selected', () => {
    expect(copyAsMarkdown(viewOf('abc', [[1, 1]]))).toBe('')
    expect(clipboard.text).toBe('old')
  })
})

describe('Paste as Plain Text', () => {
  it('puts the clipboard text in place of the selection, the caret after it', async () => {
    clipboard.text = '<b>x</b>\n- y'
    const view = viewOf('one two', [[4, 7]])
    expect(await pasteAsPlainText(view)).toBe(true)
    expect(withCaret(view.state)).toBe('one <b>x</b>\n- y|')
  })

  it('does nothing when the clipboard has no text', async () => {
    clipboard.text = ''
    const view = viewOf('one', [[3, 3]])
    expect(await pasteAsPlainText(view)).toBe(false)
    expect(view.state.doc.toString()).toBe('one')
  })
})
