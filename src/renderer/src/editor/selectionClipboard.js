// The context menu's Copy as Markdown and Paste as Plain Text. The editor
// holds the source, so the first copies the selected text as it is, and the
// second pastes the clipboard's text as it is.

/** The selected text: each non-empty range, one per line. */
export const selectedText = (state) =>
  state.selection.ranges
    .filter((range) => !range.empty)
    .map((range) => state.sliceDoc(range.from, range.to))
    .join(state.lineBreak)

/**
 * Put the selected text on the clipboard.
 * @returns {string} What was copied ('' when nothing is selected, and the clipboard is left alone).
 */
export const copyAsMarkdown = (view) => {
  const text = selectedText(view.state)
  if (text) window.electron.clipboard.writeText(text)
  return text
}

/**
 * Put the clipboard's text in place of the selection.
 * @returns {Promise<boolean>} False when the clipboard has no text.
 */
export const pasteAsPlainText = async (view) => {
  const text = await window.electron.clipboard.readText()
  if (!text) return false
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true })
  view.focus()
  return true
}
