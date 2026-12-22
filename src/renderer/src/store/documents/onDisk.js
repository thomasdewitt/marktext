// A tab's file changed by another program, or gone (actions of the editor store).

import log from 'electron-log'
import bus from '../../bus'
import { i18n } from '../../i18n'
import notice from '../../services/notification'
import { mergeText } from '../../util/mergeText'
import { createDocumentState } from '../help'
import { usePreferencesStore } from '../preferences'
import { ipc } from './ipc'
import { cancelAutoSave, isAskedAboutDisk, markUnsaved } from './saving'

export const onDiskActions = {
  /**
   * Take a tab's document from disk, as `change.data` has it. `merged` is the
   * text to show instead when the writer's unsaved changes were taken into it.
   */
  loadChange({ data, pathname, saving, report = 0 }, merged = data.markdown) {
    const tab = this.tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
    if (!tab) {
      // The tab may be closed in the meanwhile.
      log.error('loadChange: Cannot find tab in tab list.')
      notice.notify({
        title: i18n.global.t('store.editor.errorLoadingTabTitle'),
        message: i18n.global.t('store.editor.errorLoadingTabMessage'),
        type: 'error',
        time: 20000,
        showConfirm: false
      })
      return
    }

    // The tab stays the one it was, with its notices and what is known of its
    // page and PDF. The revision goes up like for any other change of the text.
    const { id, notifications, blogPost, latex, revision } = tab
    Object.assign(tab, createDocumentState({ ...data, markdown: merged, pathname }, id), {
      isSaved: merged === data.markdown,
      diskReport: report,
      notifications,
      blogPost,
      latex,
      revision: revision + 1
    })
    // The reloaded text may name another page, or none (e.g. after pairing
    // from the Open Blog Post dialog wrote the key into the file).
    this.BLOG_POST_ATTACH(tab)
    // The page it was paired with before is brought up to date.
    if (blogPost && tab.blogPost === blogPost) this.BLOG_POST_FOLLOW_DISK(tab, data.markdown)

    // A LaTeX file changed by another program is built like a saved one.
    this.BUILD_LATEX(tab)

    if (data.isMixedLineEndings) this.NOTE_MIXED_LINE_ENDINGS(tab)

    // Reload the editor if the tab is currently opened.
    if (tab.id === this.currentFile.id) {
      this.currentFile = tab
      bus.emit('file-changed', { id: tab.id, markdown: tab.markdown })
    }

    if (!tab.isSaved) {
      this.BLOG_POST_SHOW_SOON(tab)
      if (saving) this.SAVE(tab) // the save this change put off
      else if (usePreferencesStore().autoSave) this.AUTO_SAVE_SOON(tab)
    }
  },

  /** Say that a file whose lines ended in two ways will be saved with one. */
  NOTE_MIXED_LINE_ENDINGS({ id, filename, lineEnding }) {
    this.pushTabNotification({
      tabId: id,
      msg: i18n.global.t('store.editor.mixedLineEndingsNormalized', {
        name: filename,
        lineEnding: lineEnding.toUpperCase()
      })
    })
  },

  SET_SAVE_STATUS_WHEN_REMOVE({ pathname }) {
    for (const tab of this.tabs) if (tab.pathname === pathname) markUnsaved(tab)
  },

  LISTEN_FOR_FILE_CHANGE() {
    ipc.subscribe('mt::update-file', (_, { type, change }) => {
      const { pathname } = change
      const tab = this.tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
      if (!tab) {
        log.error(`LISTEN_FOR_FILE_CHANGE: Cannot find tab for path "${pathname}".`)
        return
      }

      const { id, isSaved, filename, markdown } = tab
      switch (type) {
        case 'unlink': {
          markUnsaved(tab)
          this.pushTabNotification({
            tabId: id,
            msg: i18n.global.t('store.editor.fileRemovedOnDisk', { name: filename }),
            style: 'warn',
            showConfirm: false,
            exclusiveType: 'file_changed'
          })
          break
        }
        case 'add':
        case 'change': {
          // An auto save now would write over what the other program wrote.
          cancelAutoSave(id)
          // Nothing of the writer's is lost: no question.
          if (isSaved || markdown === change.data.markdown) {
            this.clearTabNotifications(id, 'file_changed')
            this.loadChange(change)
            return
          }
          // Both wrote, in different places: the text has both. Not while a
          // question stands, whose answer decides what theirs is compared to.
          if (typeof change.base === 'string' && !isAskedAboutDisk(tab)) {
            const merged = mergeText(change.base, markdown, change.data.markdown)
            if (merged !== null) {
              this.loadChange(change, merged)
              return
            }
          }

          tab.diskReport = change.report ?? 0
          markUnsaved(tab)
          this.pushTabNotification({
            tabId: id,
            msg: i18n.global.t('store.editor.fileChangedOnDisk', { name: filename }),
            showConfirm: true,
            exclusiveType: 'file_changed',
            action: (status) => {
              if (status) this.loadChange(change)
              else if (usePreferencesStore().autoSave) this.AUTO_SAVE_SOON(tab) // the writer's text it is
            }
          })
          this.BUILD_LATEX_SOON(tab) // which may have waited for a save
          break
        }
        default:
          log.error(`LISTEN_FOR_FILE_CHANGE: Invalid type "${type}"`)
      }
    })
  }
}
