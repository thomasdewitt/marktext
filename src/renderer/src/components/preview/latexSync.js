// Sync between a LaTeX document's PDF and its source, in two stages. SyncTeX
// (main process, src/main/latex/synctex.js) relates a place on a page to a
// line of a source file: a whole paragraph, the way Thomas writes. The words
// around the place (common/latex/syncMatch.js) then find the character.

import { contextAtSource, refineInSource } from 'common/latex/syncMatch'

const invoke = (channel, payload) => window.electron.ipcRenderer.invoke(channel, payload)

/**
 * Where in the source a click in the PDF was written.
 *
 * @param {object} click
 * @param {string} click.pdfPath The PDF in the build folder.
 * @param {{page: number, x: number, y: number}} click.position
 * @param {object} click.context The words around the click (see docs/dev/NEW_EDITOR.md).
 * @param {(pathname: string) => Promise<string>} click.textOf The text of a source file, as it is now.
 * @returns {Promise<{pathname: string, position: {line, column}, exact: boolean, kind: string} | null>}
 *   null when SyncTeX has nothing for that place (a margin, an empty page).
 */
export const sourceOfPdfClick = async ({ pdfPath, position, context, textOf }) => {
  const found = await invoke('mt::latex-pdf-to-source', { pdfPath, position })
  if (!found) return null
  const text = await textOf(found.file)
  const { line, column, exact, kind } = refineInSource(text, found.line, context)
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
  const boxes = await invoke('mt::latex-source-to-pdf', { pdfPath, file: pathname, line: caret.line })
  if (!boxes.length) return null
  return { boxes, context: contextAtSource(text, caret) }
}
