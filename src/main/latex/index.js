// LaTeX in the running app: builds asked for by a window, and their results
// sent back to it.
//
//   renderer → main   'mt::latex-build' { tabId, pathname, unsaved }    (invoke)
//                       `unsaved`: the open files with unsaved changes, as
//                       [{ pathname, text, options }] (see sourceCopy.js)
//   main → renderer   'mt::latex-build-started' { tabId }
//                     'mt::latex-built' { tabId, pathname, ...result }   `pathname` as asked, and
//                       see `LatexBuilder.build`,
//                       or { tabId, failure: { code, message } } when no build could run
//
// The renderer asks when a document opens, when it is saved, and a moment
// after each edit (store/latexBuilds.js).
//
// And the first stage of sync between the PDF on show and its source (see
// synctex.js; the renderer refines the answer to a character with
// common/latex/syncMatch.js):
//
//   'mt::latex-pdf-to-source' { pdfPath, position }     (invoke) → { file, line } | null
//   'mt::latex-source-to-pdf' { pdfPath, file, line }   (invoke) → [PDF box]
//   'mt::latex-built-text'    { pdfPath, file }         (invoke) → the file's text as that
//                                                       PDF was built from it, or null

import { BrowserWindow, app, ipcMain } from 'electron'
import log from 'electron-log'
import { LatexBuilder } from './build'
import { pruneBuildDirs } from './buildDir'
import { builtTextOf } from './shown'
import { pdfToSource, sourceToPdf } from './synctex'

let builder = null

const send = (win, ...args) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(...args)
}

/** Build the document `texPath` belongs to and tell `win` how it went. */
const buildLatex = async (win, tabId, texPath, unsaved) => {
  if (!builder) builder = new LatexBuilder()
  send(win, 'mt::latex-build-started', { tabId })
  try {
    const result = await builder.build(texPath, unsaved)
    send(win, 'mt::latex-built', { tabId, pathname: texPath, ...result })
  } catch (error) {
    if (!error.code) log.error('LaTeX build:', error)
    send(win, 'mt::latex-built', { tabId, pathname: texPath, failure: { code: error.code || 'ERROR', message: error.message } })
  }
}

/** Called once, when the app is ready. */
export const setupLatex = () => {
  ipcMain.handle('mt::latex-build', (event, { tabId, pathname, unsaved = [] }) =>
    buildLatex(BrowserWindow.fromWebContents(event.sender), tabId, pathname, unsaved)
  )
  ipcMain.handle('mt::latex-pdf-to-source', (_event, { pdfPath, position }) => pdfToSource(pdfPath, position))
  ipcMain.handle('mt::latex-source-to-pdf', (_event, { pdfPath, file, line }) => sourceToPdf(pdfPath, { file, line }))
  ipcMain.handle('mt::latex-built-text', (_event, { pdfPath, file }) => builtTextOf(pdfPath, file))
  app.on('before-quit', () => builder && builder.dispose())
  pruneBuildDirs().then(
    (removed) => removed.length && log.info(`Removed ${removed.length} unused LaTeX build folder(s).`),
    (error) => log.warn('Could not clean the LaTeX build folders:', error)
  )
}
