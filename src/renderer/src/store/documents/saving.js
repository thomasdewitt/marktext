// Saving a tab's document, and giving its file another name or place (actions
// of the editor store). The main process writes the files
// (src/main/filesystem/saveDocuments.js).
//
// A tab is saved when its text is on disk, and only `mt::tab-saved` says so:
// it brings back the revision that was written, which is the tab's own unless
// the document was changed in the meantime. Everything that changes what a
// save would write goes through `markUnsaved`.

import log from 'electron-log'
import bus from '../../bus'
import { deepClone } from '../../util'
import { i18n } from '../../i18n'
import notice from '../../services/notification'
import { usePreferencesStore } from '../preferences'
import { useProjectStore } from '../project'
import { ipc } from './ipc'

/** The document has something to save: its text, encoding or line endings changed, or its file did. */
export const markUnsaved = (tab) => {
  tab.revision += 1
  tab.isSaved = false
}

// By tab id: the timer of an auto save waiting for the typing to pause.
const autoSaveTimers = new Map()

/** Drop a tab's waiting auto save. */
export const cancelAutoSave = (tabId) => {
  clearTimeout(autoSaveTimers.get(tabId))
  autoSaveTimers.delete(tabId)
}

/** Whether the tab's notice stands that another program changed or removed its file. */
export const isAskedAboutDisk = (tab) => tab.notifications.some((notice) => notice.exclusiveType === 'file_changed')

// An auto save within this time of the last edit does for the previews what
// their own wait after an edit would.
const SOON_MS = 1000

/** Whether an edit of the tab is saved on its own a moment later. */
export const isSavedSoon = (tab) => {
  const { autoSave, autoSaveDelay } = usePreferencesStore()
  return !!tab.pathname && autoSave && autoSaveDelay <= SOON_MS && !isAskedAboutDisk(tab)
}

/** The folder a document without a file is saved to: the sidebar's selected one, else the open folder, else ''. */
const folderForNewFiles = () => {
  const { activeItem, projectTree } = useProjectStore()
  if (activeItem?.pathname) {
    if (activeItem.isDirectory) return activeItem.pathname
    if (activeItem.isFile) return window.path.dirname(activeItem.pathname)
  }
  return projectTree?.pathname || ''
}

/** A tab's document as the main process takes it to be saved. */
const saveRequest = (tab, defaultPath = folderForNewFiles(), automatic = false) => {
  const { id, revision, filename, pathname, markdown, encoding, lineEnding, adjustLineEndingOnSave, diskReport } = tab
  const options = deepClone({ encoding, lineEnding, adjustLineEndingOnSave })
  return { id, revision, filename, pathname, markdown, options, defaultPath, automatic, diskReport }
}

const send = (channel, request) => window.electron.ipcRenderer.send(channel, request)

export const savingActions = {
  /** Save a tab's document as it is now. `defaultPath` is where one without a file goes. */
  SAVE(tab, defaultPath, automatic = false) {
    cancelAutoSave(tab.id)
    send('mt::response-file-save', saveRequest(tab, defaultPath, automatic))
  },

  /**
   * Save a tab's document a moment after the last call for it. Not while its
   * notice stands that another program changed or removed the file: which text
   * to keep is then for the writer to say, by the notice or by saving.
   */
  AUTO_SAVE_SOON({ id }) {
    cancelAutoSave(id)
    autoSaveTimers.set(
      id,
      setTimeout(() => {
        autoSaveTimers.delete(id)
        const tab = this.tabs.find((t) => t.id === id)
        if (!tab || tab.isSaved) return
        if (isAskedAboutDisk(tab)) return
        this.SAVE(tab, undefined, true)
      }, usePreferencesStore().autoSaveDelay)
    )
  },

  // The menu's items ask for the file in front.
  LISTEN_FOR_SAVE() {
    ipc.subscribe('mt::editor-ask-file-save', () => {
      if (this.currentFile.id) this.SAVE(this.currentFile)
    })
    ipc.subscribe('mt::editor-ask-file-save-as', () => {
      if (this.currentFile.id) send('mt::response-file-save-as', saveRequest(this.currentFile))
    })

    ipc.subscribe('mt::tab-saved', (_, { id, revision, automatic }) => {
      const tab = this.tabs.find((f) => f.id === id)
      if (!tab) return
      if (tab.revision === revision) tab.isSaved = true
      this.clearTabNotifications(id, 'file_changed')
      this.BUILD_LATEX(tab, { automatic })
    })

    ipc.subscribe('mt::tab-save-failure', (_, tabId, msg) => {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) {
        notice.notify({
          title: i18n.global.t('dialog.saveFailure'),
          message: msg,
          type: 'error',
          time: 20000,
          showConfirm: false
        })
        return
      }

      tab.isSaved = false
      this.BUILD_LATEX(tab) // which waited for the save
      this.pushTabNotification({
        tabId,
        msg: i18n.global.t('store.editor.errorWhileSaving', { msg }),
        style: 'crit'
      })
    })
  },

  /**
   * Ask whether to save a tab's changes, and close it unless the writer
   * cancels. A document without a file asks where to go (no folder is given):
   * its tab will not be there to show what became of it.
   */
  CLOSE_UNSAVED_TAB(file) {
    send('mt::save-and-close-tabs', [saveRequest(file, '')])
  },

  // The window is about to close.
  LISTEN_FOR_CLOSE() {
    ipc.subscribe('mt::ask-for-close', () => {
      const unsaved = this.tabs.filter((tab) => !tab.isSaved)
      if (unsaved.length) {
        send('mt::close-window-confirm', unsaved.map((tab) => saveRequest(tab)))
      } else {
        window.electron.ipcRenderer.send('mt::close-window')
      }
    })
  },

  // --- The file's name and place ---------------------------------------------

  LISTEN_FOR_SET_PATHNAME() {
    // A document has another file: a new one's first, or after Save As, a
    // rename or a move. Whether its text is in it is for `mt::tab-saved` to say.
    ipc.subscribe('mt::set-pathname', (_, { id, pathname, filename }) => {
      const tab = this.tabs.find((f) => f.id === id)
      if (!tab) {
        log.error('[ERROR] Cannot change file path from unknown tab.')
        return
      }

      // A tab already open on that path shows a file that was just replaced.
      const replaced = this.tabs.find(
        (t) => t.id !== id && window.fileUtils.isSamePathSync(t.pathname, pathname)
      )
      Object.assign(tab, { filename, pathname })
      if (replaced) this.CLOSE_TAB(replaced)
      if (id === this.currentFile.id) window.DIRNAME = window.path.dirname(pathname)
      this.BUILD_LATEX(tab)
    })
  },

  LISTEN_FOR_MOVE_TO() {
    ipc.subscribe('mt::editor-move-file', () => {
      const { id, pathname } = this.currentFile
      if (!id) return
      if (pathname) send('mt::response-file-move-to', { id, pathname })
      else this.SAVE(this.currentFile)
    })
  },

  LISTEN_FOR_RENAME() {
    ipc.subscribe('mt::editor-rename-file', () => {
      this.RESPONSE_FOR_RENAME()
    })
  },

  /** Ask for a new name for the file in front; one that has no file yet is saved instead. */
  RESPONSE_FOR_RENAME() {
    const { id, pathname } = this.currentFile
    if (!id) return
    if (pathname) bus.emit('rename')
    else this.SAVE(this.currentFile)
  },

  /** Rename the file in front, in its folder. */
  RENAME(newFilename) {
    const { id, pathname, filename } = this.currentFile
    if (filename === newFilename) return
    const newPathname = window.path.join(window.path.dirname(pathname), newFilename)
    send('mt::rename', { id, pathname, newPathname })
  },

  /**
   * A file or a folder was renamed or moved on disk: the tabs of that file, or
   * of the files in that folder, go with it, so that a save does not bring the
   * old one back, and the main process watches the files at their new place.
   * Their text is as it was, and so is what is unsaved in it.
   */
  RENAME_IF_NEEDED({ src, dest }) {
    if (!src || !dest) return
    const { normalize, sep } = window.path
    const from = normalize(src)
    const to = normalize(dest)
    const inside = from.endsWith(sep) ? from : from + sep

    for (const tab of this.tabs) {
      if (!tab.pathname) continue
      const before = tab.pathname
      const pathname = normalize(before)
      if (window.fileUtils.isSamePathSync(pathname, from)) tab.pathname = to
      else if (pathname.startsWith(inside)) tab.pathname = to + sep + pathname.slice(inside.length)
      else continue
      tab.filename = window.path.basename(tab.pathname)
      if (tab.id === this.currentFile.id) window.DIRNAME = window.path.dirname(tab.pathname)
      window.electron.ipcRenderer.send('mt::window-tab-moved', { from: before, to: tab.pathname })
    }
  }
}
