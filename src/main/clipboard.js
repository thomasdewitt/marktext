// The clipboard, for the editor windows. Since Electron 44 the `clipboard`
// module exists only in the main process, and its reads and writes return
// promises, so the preload script and the renderer ask for them here.

import { fileURLToPath } from 'url'
import { clipboard, ipcMain } from 'electron'
import log from 'electron-log'

ipcMain.handle('mt::clipboard-write-text', (e, text) => clipboard.writeText(String(text)))
ipcMain.handle('mt::clipboard-read-text', () => clipboard.readText())

// The path of a file copied in Finder (or Explorer), or ''. Asked with
// sendSync, because a paste has to decide at once whether it takes the event;
// the answer is sent when `returnValue` is set. Electron reads the system's
// copied-files list as `text/uri-list` (file:// URIs). Not on Linux, where
// MarkText has never looked for copied files.
ipcMain.on('mt::clipboard-file-path', async (event) => {
  let filePath = ''
  try {
    if (process.platform !== 'linux') {
      const items = await clipboard.read()
      const item = items.find((candidate) => candidate.types.includes('text/uri-list'))
      if (item) {
        const uris = await (await item.getType('text/uri-list')).text()
        const first = uris.split(/\r?\n/).find((line) => line.startsWith('file:'))
        if (first) filePath = fileURLToPath(first.trim())
      }
    }
  } catch (err) {
    log.error('Cannot read a copied file from the clipboard:', err)
  }
  event.returnValue = filePath
})
