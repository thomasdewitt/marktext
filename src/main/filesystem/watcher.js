import path from 'path'
import fsPromises from 'fs/promises'
import log from 'electron-log'
import chokidar from 'chokidar'
import { exists } from 'common/filesystem'
import { hasDocumentExtension, checkPathExcludePattern } from 'common/filesystem/paths'
import { getUniqueId } from '../utils'
import { safeSend } from '../utils/safeSend'
import { decodeDocument } from '../filesystem/markdown'
import { forgetContent, forgetWindow, isKnownContent, knownContent, noteReport } from './knownContent'
import { inTurn } from './inTurn'
import { isLinux, isOsx } from '../config'
import { t } from '../i18n'

// TODO(refactor): Please see GH#1035.

// A file is read once its size has been still this long. An open document is
// shown soon: one read too early is read again when the rest arrives. The
// sidebar is in no hurry.
const SETTLED = {
  file: { stabilityThreshold: 60, pollInterval: 20 },
  dir: { stabilityThreshold: 300, pollInterval: 100 }
}
// Many programs empty a file before writing it. One found empty that was not
// is looked at again after this long.
const EMPTIED_MS = 200

const EVENT_NAME = {
  dir: 'mt::update-object-tree',
  file: 'mt::update-file'
}

// Matches a path segment that should always be ignored: a dot-entry (e.g. `.git`),
// `node_modules`, or an `*.asar` archive. The segment must be at the start of the
// tested string or follow a path separator.
const IGNORED_SEGMENT_RE = /(?:^|[/\\])(?:\..|node_modules|(?:.+\.asar))/

/**
 * Decide whether a path should be ignored by the watcher because it (or a
 * descendant segment) is a dotfile/dotfolder, node_modules, or an asar archive.
 *
 * Crucially this only considers the portion of `pathname` BELOW the watched
 * root. Matching the raw absolute path caused entire projects living under a
 * hidden ancestor folder (e.g. `~/.dotfiles/notes` or anything under
 * `~/.config`) to be ignored wholesale, leaving the file tree empty. Only
 * dot-entries beneath the watched root should be ignored, never ancestors.
 *
 * @param {string} pathname The absolute path chokidar is asking about.
 * @param {string} watchPath The absolute root that is being watched.
 * @returns {boolean}
 */
export const isIgnoredBelowRoot = (pathname, watchPath) => {
  const relative = path.relative(watchPath, pathname)
  // The watched root itself (relative === '') or any path outside of it
  // (relative starts with '..') must never be ignored on account of an
  // ancestor's name.
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep)) {
    return false
  }
  return IGNORED_SEGMENT_RE.test(relative)
}

const add = async (win, pathname, type) => {
  let stats
  try {
    stats = await fsPromises.stat(pathname)
  } catch (err) {
    // File was deleted between the watcher event and stat call
    return
  }
  const birthTime = stats.birthtime
  const isDocument = hasDocumentExtension(pathname)
  const file = {
    pathname,
    name: path.basename(pathname),
    isFile: true,
    isDirectory: false,
    birthTime,
    isDocument
  }
  if (!isDocument) return

  safeSend(win, EVENT_NAME[type], {
    type: 'add',
    change: file
  })
}

const unlink = (win, pathname, type) => {
  if (type === 'file') forgetContent(win.id, pathname)
  safeSend(win, EVENT_NAME[type], {
    type: 'unlink',
    change: { pathname }
  })
}

// The project tree only needs to know that a file changed (its headings in
// the sidebar are then read again), not what it contains now.
const change = (win, pathname) => {
  if (!hasDocumentExtension(pathname)) return
  safeSend(win, EVENT_NAME.dir, {
    type: 'change',
    change: { pathname }
  })
}

/**
 * Tell a window what a file it has open holds now, unless it knows. Not while
 * a save of the file is being written. `change` carries the document as it is
 * now, as `base` the text the window knew before (null if none), and the
 * number of this report, which the tab's saves bring back.
 *
 * @param {boolean} [saving] The writer's save was put off for this change.
 */
export const reportOpenFile = (win, pathname, endOfLine, saving = false) =>
  inTurn(pathname, async () => {
    if (win.isDestroyed()) return
    const windowId = win.id
    const before = knownContent(windowId, pathname)
    let data
    let base = null
    let report
    try {
      let bytes = await fsPromises.readFile(pathname)
      if (!bytes.length && before?.length) {
        await new Promise((resolve) => setTimeout(resolve, EMPTIED_MS))
        bytes = await fsPromises.readFile(pathname)
      }
      if (isKnownContent(windowId, pathname, bytes)) return
      data = decodeDocument(bytes, pathname, endOfLine)
      if (before) base = decodeDocument(before, pathname, endOfLine).markdown
      report = noteReport(windowId, pathname, bytes)
    } catch (err) {
      if (err.code === 'ENOENT') return // gone again: `unlink` says so
      safeSend(win, 'mt::show-notification', {
        title: t('dialog.watcherIoError'),
        type: 'error',
        message: err.message
      })
      return
    }
    safeSend(win, EVENT_NAME.file, { type: 'change', change: { pathname, data, base, saving, report } })
  })

const addDir = (win, pathname, type) => {
  if (type === 'file') return

  const directory = {
    pathname,
    name: path.basename(pathname),
    isCollapsed: true,
    isDirectory: true,
    isFile: false,
    isDocument: false,
    folders: [],
    files: []
  }

  safeSend(win, 'mt::update-object-tree', {
    type: 'addDir',
    change: directory
  })
}

const unlinkDir = (win, pathname, type) => {
  if (type === 'file') return

  const directory = { pathname }
  safeSend(win, 'mt::update-object-tree', {
    type: 'unlinkDir',
    change: directory
  })
}

class Watcher {
  /**
   * @param {Preference} preferences The preference instance.
   */
  constructor (preferences) {
    this._preferences = preferences
    this.watchers = {}
  }

  // Watch a file or directory and return a unwatch function.
  watch (win, watchPath, type = 'dir'/* file or dir */) {
    // FSEvents is reliable on modern macOS; respect the user preference
    // there too instead of force-enabling polling. Network-share users
    // who hit FSEvents quirks can still opt in via the preference.
    const usePolling = !!this._preferences.getItem('watcherUsePolling')

    const id = getUniqueId()
    const watcher = chokidar.watch(watchPath, {
      ignored: (pathname, fileInfo) => {
        // This function is called twice, once with a single argument (the path),
        // second time with two arguments (the path and the "fs.Stats" object of that path).
        if (!fileInfo) {
          return isIgnoredBelowRoot(pathname, watchPath)
        }

        if (isIgnoredBelowRoot(pathname, watchPath)) {
          return true
        }

        if (checkPathExcludePattern(pathname, this._preferences.getItem('treePathExcludePatterns'))) {
          return true
        }
        if (fileInfo.isDirectory()) {
          return false
        }
        return !hasDocumentExtension(pathname)
      },
      ignoreInitial: type === 'file',
      persistent: true,
      ignorePermissionErrors: true,

      // Just to be sure when a file is replaced with a directory don't watch recursively.
      depth: type === 'file' ? (isOsx ? 1 : 0) : undefined,

      // Please see GH#1043
      awaitWriteFinish: SETTLED[type],

      // Settings options
      usePolling
    })

    let disposed = false
    let enospcReached = false
    let renameTimer = null

    watcher
      .on('add', async pathname => {
        try {
          if (type === 'file') await reportOpenFile(win, pathname, this._preferences.getPreferredEol())
          else await add(win, pathname, type)
        } catch (err) {
          log.error('Watcher add handler failed:', err)
        }
      })
      .on('change', async pathname => {
        try {
          if (type === 'file') await reportOpenFile(win, pathname, this._preferences.getPreferredEol())
          else await change(win, pathname)
        } catch (err) {
          log.error('Watcher change handler failed:', err)
        }
      })
      .on('unlink', pathname => unlink(win, pathname, type))
      .on('addDir', pathname => addDir(win, pathname, type))
      .on('unlinkDir', pathname => unlinkDir(win, pathname, type))
      .on('raw', (event, subpath, details) => {
        if (global.MARKTEXT_DEBUG_VERBOSE >= 3) {
          console.log('watcher: ', event, subpath, details)
        }

        // Fix atomic rename on Linux (chokidar#591).
        // TODO: This should also apply to macOS.
        // TODO: Do we need to rewatch when the watched directory was renamed?
        if (isLinux && type === 'file' && event === 'rename') {
          if (renameTimer) {
            clearTimeout(renameTimer)
          }
          renameTimer = setTimeout(async () => {
            renameTimer = null
            if (disposed) {
              return
            }

            const fileExists = await exists(watchPath)
            if (fileExists) {
              // File still exists but we need to rewatch the file because the inode has changed.
              watcher.unwatch(watchPath)
              watcher.add(watchPath)
            }
          }, 150)
        }
      })
      .on('error', error => {
        // Check if too many file descriptors are opened and notify the user about this issue.
        if (error.code === 'ENOSPC') {
          if (!enospcReached) {
            enospcReached = true
            log.warn('inotify limit reached: Too many file descriptors are opened.')

            safeSend(win, 'mt::show-notification', {
              title: t('dialog.inotifyLimit'),
              type: 'warning',
              message: t('dialog.inotifyLimitDetail')
            })
          }
        } else {
          log.error('Error while watching files:', error)
        }
      })

    const closeFn = () => {
      disposed = true
      if (this.watchers[id]) {
        delete this.watchers[id]
      }
      if (renameTimer) {
        clearTimeout(renameTimer)
        renameTimer = null
      }
      watcher.close()
    }

    this.watchers[id] = {
      win,
      watcher,
      pathname: watchPath,
      type,

      close: closeFn
    }

    // unwatcher function
    return closeFn
  }

  // Remove a single watcher.
  unwatch (win, watchPath, type = 'dir') {
    for (const id of Object.keys(this.watchers)) {
      const w = this.watchers[id]
      if (
        w.win === win &&
        w.pathname === watchPath &&
        w.type === type
      ) {
        w.watcher.close()
        delete this.watchers[id]
        if (type === 'file') forgetContent(win.id, watchPath)
        break
      }
    }
  }

  // Remove all watchers from the given window id.
  unwatchByWindowId (windowId) {
    forgetWindow(windowId)
    const watchers = []
    const watchIds = []
    for (const id of Object.keys(this.watchers)) {
      const w = this.watchers[id]
      if (w.win.id === windowId) {
        watchers.push(w.watcher)
        watchIds.push(id)
      }
    }
    if (watchers.length) {
      watchIds.forEach(id => delete this.watchers[id])
      watchers.forEach(watcher => watcher.close())
    }
  }

  close () {
    Object.keys(this.watchers).forEach(id => this.watchers[id].close())
    this.watchers = {}
  }
}

export default Watcher
