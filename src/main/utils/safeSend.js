/**
 * Send a message to a window unless it is gone: the answer to something slow
 * (a save, a build, the file watcher) can arrive after the window was closed,
 * and sending to a destroyed window throws.
 */
export const safeSend = (win, ...args) => {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(...args)
  }
}
