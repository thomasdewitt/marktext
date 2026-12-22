// LaTeX in the running app: builds asked for by a window, and their results
// sent back to it.
//
//   renderer → main   'mt::latex-build' { tabId, pathname, unsaved, automatic }    (invoke)
//                       `unsaved`: the open files with unsaved changes, as
//                       [{ pathname, text, options }] (see sourceCopy.js)
//                       `automatic`: of an auto save, so not a text the writer put forward
//   main → renderer   'mt::latex-build-started' { tabId }
//                     'mt::latex-built' { tabId, pathname, ...result }   `pathname` as asked, and
//                       see `LatexBuilder.build`,
//                       or { tabId, failure: { code, message } } when no build could run
//
// The renderer asks when a document opens, when it is saved, and a moment
// after each edit (store/latexBuilds.js), and when a file the document reads
// changed on disk (inputs.js).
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
import { stopWatchingInputs, watchInputs } from './inputs'
import { builtTextOf } from './shown'
import { pdfToSource, sourceToPdf } from './synctex'
import { safeSend } from '../utils/safeSend'

let builder = null

/** Build the document `texPath` belongs to and tell `win` how it went. */
const buildLatex = async (win, tabId, texPath, unsaved, automatic) => {
  if (!builder) builder = new LatexBuilder()
  safeSend(win, 'mt::latex-build-started', { tabId })
  const builtFrom = Date.now()
  try {
    const result = await builder.build(texPath, unsaved, { automatic })
    safeSend(win, 'mt::latex-built', { tabId, pathname: texPath, ...result })
    if (!win.isDestroyed()) {
      watchInputs(win.webContents, result, builtFrom).catch((error) => log.error('LaTeX inputs:', error))
    }
  } catch (error) {
    if (!error.code) log.error('LaTeX build:', error)
    safeSend(win, 'mt::latex-built', { tabId, pathname: texPath, failure: { code: error.code || 'ERROR', message: error.message } })
  }
}

/** Called once, when the app is ready. */
export const setupLatex = () => {
  ipcMain.handle('mt::latex-build', (event, { tabId, pathname, unsaved = [], automatic = false }) =>
    buildLatex(BrowserWindow.fromWebContents(event.sender), tabId, pathname, unsaved, automatic)
  )
  ipcMain.on('mt::latex-unwatch', (event, root) => stopWatchingInputs(event.sender, root))
  ipcMain.handle('mt::latex-pdf-to-source', (_event, { pdfPath, position }) => pdfToSource(pdfPath, position))
  ipcMain.handle('mt::latex-source-to-pdf', (_event, { pdfPath, file, line }) => sourceToPdf(pdfPath, { file, line }))
  ipcMain.handle('mt::latex-built-text', (_event, { pdfPath, file }) => builtTextOf(pdfPath, file))
  app.on('before-quit', () => builder && builder.dispose())
  pruneBuildDirs().then(
    (removed) => removed.length && log.info(`Removed ${removed.length} unused LaTeX build folder(s).`),
    (error) => log.warn('Could not clean the LaTeX build folders:', error)
  )
}
