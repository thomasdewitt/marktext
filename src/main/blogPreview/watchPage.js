// Tells an editor window when the page its blog preview shows, or a file next
// to it (a plot page, data it fetches), changes on disk: a script rebuilding
// the site, another editor. The window reloads the preview.
//
// MarkText's own writes to the page reload the preview already, so each
// message carries when the files last changed (their newest mtime); the
// window skips it when it has reloaded since.

import fs from 'fs'
import path from 'path'
import chokidar from 'chokidar'

// A burst of writes (a build script) makes one message.
const QUIET_MS = 300
// The page's folder and two levels below it.
const DEPTH = 2

// By webContents id: { dir, watcher, timer, changedAt }
const watchers = new Map()

export const stopWatchingPage = (contents) => {
  const entry = watchers.get(contents.id)
  if (!entry) return
  watchers.delete(contents.id)
  clearTimeout(entry.timer)
  entry.watcher.close().catch(() => {})
}

const modifiedAt = async (file) => {
  try {
    return (await fs.promises.stat(file)).mtimeMs
  } catch {
    return Date.now() // removed: it changed now
  }
}

/** Watch the folder of `htmlPath` for `contents`, in place of what it watched before. */
export const watchPage = (contents, htmlPath) => {
  const dir = path.dirname(htmlPath)
  const current = watchers.get(contents.id)
  if (current && current.dir === dir) return
  stopWatchingPage(contents)
  if (!current) contents.once('destroyed', () => stopWatchingPage(contents))

  const entry = { dir, timer: null, changedAt: 0 }
  // Not the note itself, when it is kept beside its page: no page loads it.
  entry.watcher = chokidar.watch(dir, {
    ignoreInitial: true,
    depth: DEPTH,
    ignored: (p) => p !== dir && /^\.|^node_modules$|\.(md|markdown)$/i.test(path.basename(p))
  })
  entry.watcher.on('all', async (event, file) => {
    if (!['add', 'change', 'unlink'].includes(event)) return
    const changedAt = await modifiedAt(file)
    if (watchers.get(contents.id) !== entry) return // replaced meanwhile
    entry.changedAt = Math.max(entry.changedAt, changedAt)
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      if (contents.isDestroyed()) return
      contents.send('mt::blog-preview-page-changed', { changedAt: entry.changedAt })
      entry.changedAt = 0
    }, QUIET_MS)
  })
  entry.watcher.on('error', () => {}) // a folder that went away: nothing to reload
  watchers.set(contents.id, entry)
}
