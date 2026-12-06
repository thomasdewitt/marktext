// LaTeX in the running app: builds asked for by a window, and their results
// sent back to it.
//
//   renderer → main   'mt::latex-build' { tabId, pathname }    (invoke)
//   main → renderer   'mt::latex-build-started' { tabId }
//                     'mt::latex-built' { tabId, ...result }   see `LatexBuilder.build`,
//                       or { tabId, failure: { code, message } } when no build could run
//
// A `.tex` is also built every time it is saved (see `buildAfterSave`).
//
// And the first stage of sync between a built PDF and its source (see
// synctex.js; the renderer refines the answer to a character with
// common/latex/syncMatch.js):
//
//   'mt::latex-pdf-to-source' { pdfPath, position }     (invoke) → { file, line } | null
//   'mt::latex-source-to-pdf' { pdfPath, file, line }   (invoke) → [PDF box]

import { BrowserWindow, app, ipcMain } from 'electron'
import log from 'electron-log'
import { documentKind } from 'common/filesystem/documentKind'
import { LatexBuilder } from './build'
import { pruneBuildDirs } from './buildDir'
import { pdfToSource, sourceToPdf } from './synctex'

let builder = null

const send = (win, ...args) => {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(...args)
}

/** Build the document `texPath` belongs to and tell `win` how it went. */
export const buildLatex = async (win, tabId, texPath) => {
  if (!builder) builder = new LatexBuilder()
  send(win, 'mt::latex-build-started', { tabId })
  try {
    const result = await builder.build(texPath)
    send(win, 'mt::latex-built', { tabId, ...result })
  } catch (error) {
    if (!error.code) log.error('LaTeX build:', error)
    send(win, 'mt::latex-built', { tabId, failure: { code: error.code || 'ERROR', message: error.message } })
  }
}

/** A file was saved: if it is LaTeX, build its document. */
export const buildAfterSave = (win, tabId, pathname) => {
  if (documentKind(pathname) === 'latex') buildLatex(win, tabId, pathname)
}

/** Called once, when the app is ready. */
export const setupLatex = () => {
  ipcMain.handle('mt::latex-build', (event, { tabId, pathname }) =>
    buildLatex(BrowserWindow.fromWebContents(event.sender), tabId, pathname)
  )
  ipcMain.handle('mt::latex-pdf-to-source', (_event, { pdfPath, position }) => pdfToSource(pdfPath, position))
  ipcMain.handle('mt::latex-source-to-pdf', (_event, { pdfPath, file, line }) => sourceToPdf(pdfPath, { file, line }))
  app.on('before-quit', () => builder && builder.dispose())
  pruneBuildDirs().then(
    (removed) => removed.length && log.info(`Removed ${removed.length} unused LaTeX build folder(s).`),
    (error) => log.warn('Could not clean the LaTeX build folders:', error)
  )
}
