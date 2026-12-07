// What the Markdown layer's image input needs from the app (see
// languages/markdown/imageInput.js): Node's path module and the paths of
// dropped and copied files, from the preload, and the app's notices.
//
//   extensions: [markdown({ pathname }), imageInput(appImageHost)]
//   bus 'insert-image' (a path) → insertImage(view, path)

import notice from '@/services/notification'
import { guessClipboardFilePath } from '@/util/clipboard'

/** @type {import('./languages/markdown/imageInput').ImageHost} */
export const appImageHost = {
  path: window.path,
  // Electron no longer gives a dropped File a `path`; the preload asks webUtils.
  pathOf: (file) => window.electron.webUtils.getPathForFile(file),
  clipboardFilePath: guessClipboardFilePath,
  warn: ({ title, message }) => notice.notify({ title, type: 'warning', message })
}
