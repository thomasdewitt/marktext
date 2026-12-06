// Sync between a LaTeX document's PDF and its source, in two stages. SyncTeX
// (main process, src/main/latex/synctex.js) relates a place on a page to a
// line of a source file: a whole paragraph, the way Thomas writes. The words
// around the place (common/latex/syncMatch.js) then find the character.
//
// SyncTeX counts lines in the text the PDF was built from, which the editor
// may have moved on from by a build or two; `mapLine` takes a line of one
// text to the same line of the other.

import { contextAtSource, mapLine, refineInSource } from 'common/latex/syncMatch'

const invoke = (channel, payload) => window.electron.ipcRenderer.invoke(channel, payload)

// A line of the text `from` in the text `to`. A text that cannot be read
// (null) is taken to be the same as the other.
const lineIn = (from, to, line) => (from === null || to === null || from === to ? line : mapLine(from, to, line))

/**
 * Where in the source a click in the PDF was written.
 *
 * @param {object} click
 * @param {string} click.pdfPath The PDF on show.
 * @param {{page: number, x: number, y: number}} click.position
 * @param {object} click.context The words around the click (see docs/dev/NEW_EDITOR.md).
 * @param {(pathname: string) => Promise<string>} click.textOf The text of a source file, as it is now.
 * @returns {Promise<{pathname: string, position: {line, column}, exact: boolean, kind: string} | null>}
 *   null when SyncTeX has nothing for that place (a margin, an empty page).
 */
export const sourceOfPdfClick = async ({ pdfPath, position, context, textOf }) => {
  const found = await invoke('mt::latex-pdf-to-source', { pdfPath, position })
  if (!found) return null
  const [text, built] = await Promise.all([
    textOf(found.file),
    invoke('mt::latex-built-text', { pdfPath, file: found.file })
  ])
  const { line, column, exact, kind } = refineInSource(text, lineIn(built, text, found.line), context)
  return { pathname: found.file, position: { line, column }, exact, kind }
}

/**
 * Where the PDF shows a place in the source, as the PDF pane's `reveal`
 * takes it: the boxes of the printed lines SyncTeX names, and the words
 * around the place for the pane to find among them.
 *
 * @returns {Promise<{boxes: object[], context: object} | null>} null when the
 *   line made nothing in the PDF (the preamble, a file the document does not use).
 */
export const pdfPlaceOfSource = async ({ pdfPath, pathname, text, caret }) => {
  const built = await invoke('mt::latex-built-text', { pdfPath, file: pathname })
  const line = lineIn(text, built, caret.line)
  const boxes = await invoke('mt::latex-source-to-pdf', { pdfPath, file: pathname, line })
  if (!boxes.length) return null
  return { boxes, context: contextAtSource(text, caret) }
}
