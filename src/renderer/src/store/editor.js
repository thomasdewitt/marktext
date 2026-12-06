import dayjs from 'dayjs'
import log from 'electron-log'
import bus from '../bus'
import { hasKeys, getUniqueId, deepClone } from '../util'
import { EMPTY_LATEX_BUILD, LIVE_BUILD_DELAY_MS, afterBuild, tabsOfBuild, tabsToBuild, unsavedInputs } from './latexBuilds'
import {
  createDocumentState,
  getOptionsFromState,
  getSingleFileState,
  getBlankFileState
} from './help'
import notice from '../services/notification'
import {
  FileEncodingCommand,
  LineEndingCommand,
  QuickOpenCommand,
  TrailingNewlineCommand
} from '../commands'
import { defineStore } from 'pinia'
import { usePreferencesStore } from './preferences'
import { useProjectStore } from './project'
import { useLayoutStore } from './layout'
import { useMainStore } from '.'
import { useNavigatorStore } from './navigator'
import { headingsFromMarkdown } from './markdownHeading'
import { kindOfTab } from 'common/filesystem/documentKind'
import { i18n } from '../i18n'
import { createIpcRegistry } from '../util/ipcSubscriptions'
import {
  pairedPagePath,
  rememberSaved,
  savedMarkdown,
  forgetTab as forgetBlogPostTab,
  pageLabel,
  syncWithPage
} from '../components/blogPost/pairing'

const ipc = createIpcRegistry()

const autoSaveTimers = new Map()
// By tab id: the timer of a LaTeX build waiting for the typing to pause.
const liveBuildTimers = new Map()

// Hand a file to the main process to save (`channel` is Save or Save As).
const sendFileToMain = (channel, { id, filename, pathname, markdown }, options, defaultPath) =>
  window.electron.ipcRenderer.send(channel, id, filename, pathname, markdown, deepClone(options), defaultPath)

// Whether two heading lists show the same outline. This runs on every
// keystroke, so it compares the few fields directly (a generic deep-equal
// took several milliseconds on these lists).
const sameHeadings = (a, b) =>
  a.length === b.length &&
  a.every((heading, index) => {
    const other = b[index]
    return (
      heading.content === other.content &&
      heading.lvl === other.lvl &&
      heading.slug === other.slug &&
      heading.line === other.line
    )
  })

export const useEditorStore = defineStore('editor', {
  state: () => ({
    currentFile: {},
    tabs: [],
    listToc: [] // Headings of the current file; used to find the github-slug to jump to
  }),

  actions: {
    /**
     * Copies the specified heading's github-slug to the clipboard.
     * @param {string} id The heading-id to copy.
     */
    copyGithubSlug(key) {
      const item = this.listToc.find((i) => i.slug === key)

      if (item) {
        window.electron.clipboard.writeText(`#${item.githubSlug}`)
        notice.notify({
          title: i18n.global.t('store.editor.anchorLinkCopied'),
          type: 'primary',
          time: 2000,
          showConfirm: false
        })
      } else {
        log.warn(i18n.global.t('store.editor.tocItemNotFound', { key }))
      }
    },

    /**
     * Update scroll position for the currentFile
     */
    updateScrollPosition(scrollTop) {
      this.currentFile.scrollTop = scrollTop
    },

    /**
     * Push a tab specific notification on stack that never disappears.
     */
    pushTabNotification(data) {
      const defaultAction = () => {}
      const { tabId, msg } = data
      const action = data.action || defaultAction
      const showConfirm = data.showConfirm || false
      const style = data.style || 'info'
      // Whether only one notification should exist.
      const exclusiveType = data.exclusiveType || ''

      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab) {
        log.error(i18n.global.t('store.editor.tabNotFound'))
        return
      }

      const { notifications } = tab

      // Remove the old notification if only one should exist.
      if (exclusiveType) {
        const index = notifications.findIndex((n) => n.exclusiveType === exclusiveType)
        if (index >= 0) {
          // Reorder current notification
          notifications.splice(index, 1)
        }
      }

      // Push new notification on stack.
      notifications.push({
        msg,
        showConfirm,
        style,
        exclusiveType,
        action
      })
    },

    clearTabNotifications(tabId, exclusiveType) {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab || !Array.isArray(tab.notifications) || !exclusiveType) {
        return
      }

      tab.notifications = tab.notifications.filter((n) => n.exclusiveType !== exclusiveType)
    },

    loadChange(change) {
      const { tabs, currentFile } = this
      const { data, pathname } = change
      const {
        isMixedLineEndings,
        lineEnding,
        adjustLineEndingOnSave,
        trimTrailingNewline,
        encoding,
        markdown,
        filename
      } = data
      const options = { encoding, lineEnding, adjustLineEndingOnSave, trimTrailingNewline }
      // Create a new document and update few entires later.
      const newFileState = getSingleFileState({ markdown, filename, pathname, options })

      const tab = tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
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

      // Backup few entries that we need to restore later.
      const oldId = tab.id
      const oldNotifications = tab.notifications
      const oldBlogPost = tab.blogPost
      const oldLatex = tab.latex
      let oldHistory = null
      if (tab.history.index >= 0 && tab.history.stack.length >= 1) {
        // Allow to restore the old document.
        oldHistory = {
          stack: [tab.history.stack[tab.history.index]],
          index: 0
        }

        // Free reference from array
        tab.history.index--
        tab.history.stack.pop()
      }

      // Update file content and restore some entries.
      Object.assign(tab, newFileState)
      tab.id = oldId
      tab.notifications = oldNotifications
      tab.blogPost = oldBlogPost
      tab.latex = oldLatex
      if (oldHistory) {
        tab.history = oldHistory
      }
      // The reloaded text may name another page, or none (e.g. after pairing
      // from the Open Blog Post dialog wrote the key into the file).
      this.BLOG_POST_ATTACH(tab)

      // Handing the reloaded markdown to Muya triggers an import/export
      // round-trip that can normalise the text (whitespace, list indentation,
      // heading spacing, etc.). Suppress the false "unsaved" mark on that first
      // change event, exactly like NEW_TAB_WITH_CONTENT does on file-open —
      // otherwise the reloaded tab is marked dirty and (with autosave) silently
      // rewrites the on-disk file with Muya's normalised formatting.
      tab._pendingMuyaRoundtrip = kindOfTab(tab) === 'markdown'
      // A LaTeX file changed by another program is built like a saved one.
      this.BUILD_LATEX(tab)

      if (isMixedLineEndings) {
        this.pushTabNotification({
          tabId: tab.id,
          msg: i18n.global.t('store.editor.mixedLineEndingsNormalized', {
            name: filename,
            lineEnding: lineEnding.toUpperCase()
          }),
          showConfirm: false,
          style: 'info',
          exclusiveType: ''
        })
      }

      // Reload the editor if the tab is currently opened.
      if (pathname === currentFile.pathname) {
        this.currentFile = tab
        const { id, cursor, history, scrollTop, blocks } = tab
        bus.emit('file-changed', {
          id,
          markdown,
          cursor,
          renderCursor: true,
          history,
          scrollTop,
          blocks
        })
      }
    },

    FORMAT_LINK_CLICK({ data, dirname }) {
      // Check if the link starts with a #, that is a local anchor link.

      if (data.href.length > 0 && data.href[0] === '#') {
        const anchorSlug = data.href.substring(1)
        if (!anchorSlug) return

        // Find the block with the anchor slug from the TOC
        for (const item of this.listToc) {
          if (item.githubSlug === anchorSlug) {
            // Scroll to the corresponding element that matches this github-slug
            bus.emit('scroll-to-header', item.slug)
            return
          }
        }

        return
      }

      window.electron.ipcRenderer.send('mt::format-link-click', { data, dirname })
    },

    LISTEN_SCREEN_SHOT() {
      ipc.subscribe('mt::screenshot-captured', () => {
        bus.emit('screenshot-captured')
      })
    },

    // image path auto complement
    ASK_FOR_IMAGE_AUTO_PATH(src) {
      const { pathname } = this.currentFile
      if (pathname) {
        let rs
        const promise = new Promise((resolve) => {
          rs = resolve
        })
        const id = getUniqueId()
        window.electron.ipcRenderer.once(`mt::response-of-image-path-${id}`, (_, files) => {
          rs(files)
        })
        window.electron.ipcRenderer.send('mt::ask-for-image-auto-path', {
          pathname,
          src,
          id
        })
        return promise
      } else {
        return Promise.resolve([])
      }
    },

    SEARCH(searchMatches) {
      // Muya hands back the one object it keeps and changes in place. Store a
      // fresh one each time, so the find bar's counter follows every search
      // and every step to the next match.
      const { value, matches, index } = searchMatches
      this.currentFile.searchMatches = { value, matches, index }
    },

    // We need to update line endings menu when changing tabs.
    UPDATE_LINE_ENDING_MENU() {
      const { lineEnding } = this.currentFile
      if (lineEnding) {
        const { windowId } = global.marktext.env
        window.electron.ipcRenderer.send('mt::update-line-ending-menu', windowId, lineEnding)
      }
    },

    // The Save and Save As menu items ask for the current file; answer with it.
    LISTEN_FOR_SAVE() {
      const projectStore = useProjectStore()
      const answer = (channel) => () => {
        if (!this.currentFile.id) return
        sendFileToMain(channel, this.currentFile, getOptionsFromState(this.currentFile), getRootFolderFromState(projectStore))
      }
      ipc.subscribe('mt::editor-ask-file-save', answer('mt::response-file-save'))
      ipc.subscribe('mt::editor-ask-file-save-as', answer('mt::response-file-save-as'))
    },

    LISTEN_FOR_SET_PATHNAME() {
      ipc.subscribe('mt::set-pathname', (_, fileInfo) => {
        const { tabs } = this
        const { pathname, id } = fileInfo
        const tab = tabs.find((f) => f.id === id)
        if (!tab) {
          log.error('[ERROR] Cannot change file path from unknown tab.')
          return
        }

        // If a tab with the same file path already exists we need to close the tab.
        // The existing tab is overwritten by this tab.
        const existingTab = tabs.find(
          (t) => t.id !== id && window.fileUtils.isSamePathSync(t.pathname, pathname)
        )
        if (existingTab) {
          this.CLOSE_TAB(existingTab)
        }

        // SET_PATHNAME
        const { filename } = fileInfo
        if (id === this.currentFile.id && pathname) {
          window.DIRNAME = window.path.dirname(pathname)
        }
        if (tab) {
          Object.assign(tab, { filename, pathname, isSaved: true })
          this.BUILD_LATEX(tab)
        }
      })

      ipc.subscribe('mt::latex-build-started', (_, { tabId }) => {
        const asked = this.tabs.find((f) => f.id === tabId)
        if (!asked) return
        for (const tab of tabsOfBuild(this.tabs, tabId, asked.latex && asked.latex.root)) {
          tab.latex = { ...EMPTY_LATEX_BUILD, ...tab.latex, building: true }
        }
      })

      ipc.subscribe('mt::latex-built', (_, { tabId, ...result }) => {
        for (const tab of tabsOfBuild(this.tabs, tabId, result.root)) {
          tab.latex = afterBuild(tab.latex, result)
        }
      })

      ipc.subscribe('mt::tab-saved', (_, tabId) => {
        const tab = this.tabs.find((f) => f.id === tabId)
        if (tab) {
          tab.isSaved = true
          this.BUILD_LATEX(tab)
        }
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
        this.pushTabNotification({
          tabId,
          msg: i18n.global.t('store.editor.errorWhileSaving', { msg }),
          style: 'crit'
        })
      })
    },

    // --- blog-post pairing -------------------------------------------------
    //
    // A note with `blog_html` in its front matter is paired with that page:
    // every save of the note rewrites the page's article body (and only
    // that). `tab.blogPost` is { htmlPath, held, revision }: `held` is true
    // while a question about the page is unanswered or after choosing to
    // hold, and then saves leave the page alone; `revision` goes up by one
    // after every write of the page, for the preview pane to reload on.

    /** Pair `tab` with the page its text names, or unpair it if none. */
    BLOG_POST_ATTACH(tab) {
      if (!tab) return
      const htmlPath = pairedPagePath(tab.pathname, tab.markdown)
      if (!htmlPath) {
        if (tab.blogPost) this.clearTabNotifications(tab.id, 'blog_post')
        tab.blogPost = null
        forgetBlogPostTab(tab.id)
        return
      }
      rememberSaved(tab.id, tab.markdown)
      if (tab.blogPost && tab.blogPost.htmlPath === htmlPath) return
      tab.blogPost = { htmlPath, held: false, revision: 0 }
      // Look once on open: has the page's body been edited since MarkText
      // last wrote it?
      this.BLOG_POST_SYNC(tab.id, 'check')
    },

    LISTEN_FOR_BLOG_POST() {
      // The main process wrote a note that names a page (any save route).
      // `markdown` is null when the saved text names no page.
      ipc.subscribe('mt::blog-post-note-saved', (_, { id, pathname, markdown }) => {
        const tab = this.tabs.find((t) => t.id === id)
        if (!tab) return
        const htmlPath = markdown === null ? null : pairedPagePath(pathname, markdown)
        if (!htmlPath) {
          // The key was taken out of the note: it is no longer paired.
          if (tab.blogPost) {
            this.clearTabNotifications(id, 'blog_post')
            tab.blogPost = null
            forgetBlogPostTab(id)
          }
          return
        }
        rememberSaved(id, markdown)
        if (!tab.blogPost || tab.blogPost.htmlPath !== htmlPath) {
          tab.blogPost = { htmlPath, held: false, revision: 0 }
        }
        if (!tab.blogPost.held) {
          this.BLOG_POST_SYNC(id, 'save')
        }
      })
    },

    /**
     * Check or update the tab's page from the note as last saved.
     * mode: 'check' | 'save' | 'overwrite' (see main/filesystem/blogPostSync.js).
     */
    async BLOG_POST_SYNC(tabId, mode) {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab || !tab.blogPost) return
      const { htmlPath } = tab.blogPost
      let result
      try {
        result = await syncWithPage(tabId, {
          htmlPath,
          markdown: savedMarkdown(tabId),
          mode,
          preferences: usePreferencesStore()
        })
      } catch (err) {
        log.error('Blog post sync failed:', err)
        result = { status: 'error', reason: err.message }
      }

      // The tab may have been closed or re-paired while the page was read.
      if (!tab.blogPost || tab.blogPost.htmlPath !== htmlPath) return

      const { t } = i18n.global
      const page = pageLabel(htmlPath)
      switch (result.status) {
        case 'written':
          tab.blogPost.revision++
        // fall through
        case 'ok':
        case 'unchanged':
          if (mode !== 'check') tab.blogPost.held = false
          if (!tab.blogPost.held) this.clearTabNotifications(tabId, 'blog_post')
          return
        case 'drift':
        case 'unmarked':
        case 'missing':
        case 'refused':
        case 'error':
          tab.blogPost.held = true
          this.pushTabNotification({
            tabId,
            msg: t('blogPost.heldNotice', { page }),
            style: result.status === 'drift' || result.status === 'unmarked' ? 'warn' : 'crit',
            exclusiveType: 'blog_post'
          })
          bus.emit('blog-post:ask', {
            tabId,
            kind: result.status,
            htmlPath,
            mdPath: tab.pathname,
            diff: result.diff || null,
            reason: result.reason || ''
          })
          return
        default:
          log.error(`BLOG_POST_SYNC: unknown status "${result.status}"`)
      }
    },

    /** Hold saves to the page (true), or resume them (false: check and write now). */
    BLOG_POST_HOLD(tabId, held) {
      const tab = this.tabs.find((t) => t.id === tabId)
      if (!tab || !tab.blogPost) return
      if (held) {
        tab.blogPost.held = true
        const htmlPath = tab.blogPost.htmlPath
        const page = pageLabel(htmlPath)
        this.pushTabNotification({
          tabId,
          msg: i18n.global.t('blogPost.heldNotice', { page }),
          style: 'warn',
          exclusiveType: 'blog_post'
        })
      } else {
        this.BLOG_POST_SYNC(tabId, 'save')
      }
    },

    LISTEN_FOR_CLOSE() {
      const projectStore = useProjectStore()
      ipc.subscribe('mt::ask-for-close', () => {
        const unsavedFiles = this.tabs
          .filter((file) => !file.isSaved)
          .map((file) => {
            const { id, filename, pathname, markdown } = file
            const options = getOptionsFromState(file)
            return {
              id,
              filename,
              pathname,
              markdown,
              options,
              defaultPath: getRootFolderFromState(projectStore)
            }
          })

        if (unsavedFiles.length) {
          window.electron.ipcRenderer.send('mt::close-window-confirm', deepClone(unsavedFiles))
        } else {
          window.electron.ipcRenderer.send('mt::close-window')
        }
      })
    },

    LISTEN_FOR_SAVE_CLOSE() {
      ipc.subscribe('mt::force-close-tabs-by-id', (_, tabIdList) => {
        if (Array.isArray(tabIdList) && tabIdList.length) {
          this.CLOSE_TABS(tabIdList)
        }
      })
    },

    LISTEN_FOR_MOVE_TO() {
      const projectStore = useProjectStore()
      ipc.subscribe('mt::editor-move-file', () => {
        const { id, pathname } = this.currentFile
        if (!id) return
        if (!pathname) {
          // if current file is a newly created file, just save it!
          sendFileToMain('mt::response-file-save', this.currentFile, getOptionsFromState(this.currentFile), getRootFolderFromState(projectStore))
        } else {
          // if not, move to a new(maybe) folder
          window.electron.ipcRenderer.send('mt::response-file-move-to', { id, pathname })
        }
      })
    },

    LISTEN_FOR_RENAME() {
      ipc.subscribe('mt::editor-rename-file', () => {
        this.RESPONSE_FOR_RENAME()
      })
    },

    RESPONSE_FOR_RENAME() {
      const projectStore = useProjectStore()
      const { id, pathname } = this.currentFile
      if (!id) return
      if (!pathname) {
        // if current file is a newly created file, just save it!
        sendFileToMain('mt::response-file-save', this.currentFile, getOptionsFromState(this.currentFile), getRootFolderFromState(projectStore))
      } else {
        bus.emit('rename')
      }
    },

    // ask for main process to rename this file to a new name `newFilename`
    RENAME(newFilename) {
      const { id, pathname, filename } = this.currentFile
      if (typeof filename === 'string' && filename !== newFilename) {
        const newPathname = window.path.join(window.path.dirname(pathname), newFilename)
        window.electron.ipcRenderer.send('mt::rename', {
          id,
          pathname,
          newPathname
        })
      }
    },

    RENAME_IF_NEEDED({ src, dest }) {
      if (!src || !dest) {
        return
      }

      const normalizedSrc = window.path.normalize(src)
      const normalizedDest = window.path.normalize(dest)
      const sep = window.path.sep
      const srcPrefix = normalizedSrc.endsWith(sep) ? normalizedSrc : normalizedSrc + sep

      // Map an old path to its new path when it is the renamed entry itself
      // (a file rename) or lives inside the renamed directory (a directory
      // rename). Returns null for unrelated paths. This keeps open tabs of
      // files inside a renamed folder pointing at their real on-disk location,
      // so saving no longer resurrects the old directory.
      const remap = (pathname) => {
        if (!pathname) {
          return null
        }
        const normalized = window.path.normalize(pathname)
        if (window.fileUtils.isSamePathSync(normalized, normalizedSrc)) {
          return normalizedDest
        }
        if (normalized.startsWith(srcPrefix)) {
          return normalizedDest + sep + normalized.slice(srcPrefix.length)
        }
        return null
      }

      for (const tab of this.tabs) {
        const newPathname = remap(tab.pathname)
        if (!newPathname) {
          continue
        }
        const isExactRename = window.fileUtils.isSamePathSync(
          window.path.normalize(tab.pathname),
          normalizedSrc
        )
        tab.filename = window.path.basename(newPathname)
        tab.pathname = newPathname
        // Only a direct file rename is a "no content change" event; descendant
        // tabs of a renamed directory must keep their unsaved state so pending
        // edits are still written (to the new path) on save.
        if (isExactRename) {
          tab.isSaved = true
        }
      }

      if (this.currentFile) {
        const newCurrentPathname = remap(this.currentFile.pathname || '')
        if (newCurrentPathname) {
          this.currentFile.filename = window.path.basename(newCurrentPathname)
          this.currentFile.pathname = newCurrentPathname
          window.DIRNAME = window.path.dirname(newCurrentPathname)
        }
      }
    },

    UPDATE_CURRENT_FILE(currentFile) {
      const oldCurrentFile = this.currentFile
      if (!oldCurrentFile.id || oldCurrentFile.id !== currentFile.id) {
        const { id, markdown, cursor, history, pathname, scrollTop, blocks, muyaIndexCursor } = currentFile
        window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
        this.currentFile = currentFile
        bus.emit('file-changed', {
          id,
          markdown,
          cursor,
          renderCursor: true,
          history,
          scrollTop,
          muyaIndexCursor,
          blocks
        })
      }

      if (!this.tabs.some((file) => file.id === currentFile.id)) {
        this.tabs.push(currentFile)
      }

      this.listToc = Array.isArray(currentFile.tocList) ? currentFile.tocList : []
      this.UPDATE_LINE_ENDING_MENU()
    },

    // This events are only used during window creation.
    LISTEN_FOR_BOOTSTRAP_WINDOW() {
      const preferencesStore = usePreferencesStore()
      const layoutStore = useLayoutStore()
      const projectStore = useProjectStore()
      const mainStore = useMainStore()

      // Delay load runtime commands and initialize commands.
      setTimeout(() => {
        bus.emit('cmd::register-command', new FileEncodingCommand(this))
        bus.emit(
          'cmd::register-command',
          new QuickOpenCommand({
            editor: this,
            preferences: preferencesStore,
            project: projectStore
          })
        )
        bus.emit('cmd::register-command', new LineEndingCommand(this))
        bus.emit('cmd::register-command', new TrailingNewlineCommand(this))

        setTimeout(() => {
          window.electron.ipcRenderer.send('mt::request-keybindings')
          bus.emit('cmd::sort-commands')
        }, 100)
      }, 400)

      ipc.subscribe('mt::bootstrap-editor', (_, config) => {
        const {
          addBlankTab,
          markdownList,
          lineEnding,
          sideBarVisibility,
          tabBarVisibility,
          sourceCodeModeEnabled
        } = config

        window.electron.ipcRenderer.send('mt::window-initialized')
        mainStore.SET_INITIALIZED()
        preferencesStore.SET_USER_PREFERENCE({ endOfLine: lineEnding })
        layoutStore.SET_LAYOUT({
          rightColumn: 'files',
          showSideBar: !!sideBarVisibility,
          showTabBar: !!tabBarVisibility
        })
        layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
        preferencesStore.SET_MODE({
          type: 'sourceCode',
          checked: !!sourceCodeModeEnabled
        })

        if (addBlankTab) {
          this.NEW_UNTITLED_TAB({ selected: true })
        } else if (markdownList.length) {
          let isFirst = true
          for (const markdown of markdownList) {
            this.NEW_UNTITLED_TAB({ markdown, selected: isFirst })
            isFirst = false
          }
        }
      })
    },

    // Open a new tab, optionally with content.
    LISTEN_FOR_NEW_TAB() {
      ipc.subscribe(
        'mt::open-new-tab',
        (_, markdownDocument, options = {}, selected = true) => {
          if (markdownDocument) {
            // Create tab with content.
            this.NEW_TAB_WITH_CONTENT({ markdownDocument, options, selected })
          } else {
            // Fallback: create a blank tab and always select it
            this.NEW_UNTITLED_TAB({})
          }
        }
      )

      ipc.subscribe(
        'mt::new-untitled-tab',
        (_, selected = true, markdown = '') => {
          // Create a blank tab
          this.NEW_UNTITLED_TAB({ markdown, selected })
        }
      )
    },

    LISTEN_FOR_CLOSE_TAB() {
      ipc.subscribe('mt::editor-close-tab', () => {
        const file = this.currentFile
        if (!hasKeys(file)) return
        this.CLOSE_TAB(file)
      })
    },

    LISTEN_FOR_TAB_CYCLE() {
      ipc.subscribe('mt::tabs-cycle-left', () => {
        this.CYCLE_TABS(false)
      })
      ipc.subscribe('mt::tabs-cycle-right', () => {
        this.CYCLE_TABS(true)
      })
    },

    LISTEN_FOR_SWITCH_TABS() {
      ipc.subscribe('mt::switch-tab-by-index', (_, index) => {
        this.SWITCH_TAB_BY_INDEX(index)
      })
    },

    CLOSE_TAB(file) {
      if (file.isSaved) {
        this.FORCE_CLOSE_TAB(file)
      } else {
        this.CLOSE_UNSAVED_TAB(file)
      }
    },

    FORCE_CLOSE_TAB(file) {
      const { tabs, currentFile } = this
      const index = tabs.findIndex((t) => t.id === file.id)
      if (index > -1) {
        tabs.splice(index, 1)
      }

      if (file.id && autoSaveTimers.has(file.id)) {
        const timer = autoSaveTimers.get(file.id)
        clearTimeout(timer)
        autoSaveTimers.delete(file.id)
      }
      forgetBlogPostTab(file.id)
      clearTimeout(liveBuildTimers.get(file.id))
      liveBuildTimers.delete(file.id)

      if (file.id === currentFile.id) {
        const fileState = this.tabs[index] || this.tabs[index - 1] || this.tabs[0] || {}
        this.currentFile = fileState
        if (typeof fileState.markdown === 'string') {
          const { id, markdown, cursor, history, pathname, scrollTop, blocks, muyaIndexCursor } = fileState
          window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
          bus.emit('file-changed', {
            id,
            markdown,
            cursor,
            renderCursor: true,
            history,
            scrollTop,
            muyaIndexCursor,
            blocks
          })
        } else {
          window.DIRNAME = ''
        }
      }

      this.listToc = Array.isArray(this.currentFile.tocList) ? this.currentFile.tocList : []

      const { pathname } = file
      if (pathname) {
        // The navigator showed this file's headings from the tab; from now on
        // it has to read them from disk again.
        useNavigatorStore().forgetHeadings(pathname)
        window.electron.ipcRenderer.send('mt::window-tab-closed', pathname)
      }
    },

    CLOSE_UNSAVED_TAB(file) {
      const { id, pathname, filename, markdown } = file
      const options = getOptionsFromState(file)
      window.electron.ipcRenderer.send('mt::save-and-close-tabs', [
        { id, pathname, filename, markdown, options: deepClone(options) }
      ])
    },

    CLOSE_OTHER_TABS(file) {
      this.tabs
        .filter((f) => f.id !== file.id)
        .forEach((tab) => {
          this.CLOSE_TAB(tab)
        })
    },

    CLOSE_SAVED_TABS() {
      this.tabs
        .filter((f) => f.isSaved)
        .forEach((tab) => {
          this.CLOSE_TAB(tab)
        })
    },

    CLOSE_ALL_TABS() {
      this.tabs.slice().forEach((tab) => {
        this.CLOSE_TAB(tab)
      })
    },

    CLOSE_TABS(tabIdList) {
      if (!tabIdList || tabIdList.length === 0) return

      let tabIndex = 0
      tabIdList.forEach((id) => {
        const index = this.tabs.findIndex((f) => f.id === id)
        if (index === -1) return

        const { pathname } = this.tabs[index]

        if (pathname) {
          useNavigatorStore().forgetHeadings(pathname)
          window.electron.ipcRenderer.send('mt::window-tab-closed', pathname)
        }

        this.tabs.splice(index, 1)
        if (this.currentFile.id === id) {
          this.currentFile = {}
          window.DIRNAME = ''
          if (tabIdList.length === 1) {
            tabIndex = index
          }
        }
      })

      if (!this.currentFile.id && this.tabs.length > 0) {
        this.currentFile = this.tabs[tabIndex] || this.tabs[tabIndex - 1] || this.tabs[0] || {}
        if (typeof this.currentFile.markdown === 'string') {
          const { id, markdown, cursor, history, pathname, scrollTop, blocks, muyaIndexCursor } =
            this.currentFile
          window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
          bus.emit('file-changed', {
            id,
            markdown,
            cursor,
            renderCursor: true,
            history,
            scrollTop,
            muyaIndexCursor,
            blocks
          })
        }
      }

      this.listToc = Array.isArray(this.currentFile.tocList) ? this.currentFile.tocList : []
    },

    EXCHANGE_TABS_BY_ID(tabIDs) {
      const { fromId, toId } = tabIDs
      const { tabs } = this
      const moveItem = (arr, from, to) => {
        if (from === to) return true
        const len = arr.length
        const item = arr.splice(from, 1)
        if (item.length === 0) return false

        arr.splice(to, 0, item[0])
        return arr.length === len
      }

      const fromIndex = tabs.findIndex((t) => t.id === fromId)
      if (fromIndex === -1) return

      if (!toId) {
        moveItem(tabs, fromIndex, tabs.length - 1)
      } else {
        const toIndex = tabs.findIndex((t) => t.id === toId)
        if (toIndex === -1) return
        const realToIndex = fromIndex < toIndex ? toIndex - 1 : toIndex
        moveItem(tabs, fromIndex, realToIndex)
      }
    },

    RENAME_FILE(file) {
      this.UPDATE_CURRENT_FILE(file)
      bus.emit('rename')
    },

    // Direction is a boolean where false is left and true right.
    CYCLE_TABS(direction) {
      const { tabs, currentFile } = this
      if (tabs.length <= 1) {
        return
      }

      const currentIndex = tabs.findIndex((t) => t.id === currentFile.id)
      if (currentIndex === -1) {
        log.error('CYCLE_TABS: Cannot find current tab index.')
        return
      }

      let nextTabIndex = 0
      if (!direction) {
        // Switch tab to the left.
        nextTabIndex = currentIndex === 0 ? tabs.length - 1 : currentIndex - 1
      } else {
        // Switch tab to the right.
        nextTabIndex = (currentIndex + 1) % tabs.length
      }

      const nextTab = tabs[nextTabIndex]
      if (!nextTab || !nextTab.id) {
        log.error(`CYCLE_TABS: Cannot find next tab (index="${nextTabIndex}").`)
        return
      }

      this.UPDATE_CURRENT_FILE(nextTab)
    },

    SWITCH_TAB_BY_INDEX(nextTabIndex) {
      const { tabs, currentFile } = this
      if (nextTabIndex < 0 || nextTabIndex >= tabs.length) {
        log.warn('Invalid tab index:', nextTabIndex)
        return
      }

      const currentIndex = tabs.findIndex((t) => t.id === currentFile.id)
      if (currentIndex === -1) {
        log.error('Cannot find current tab index.')
        return
      }

      const nextTab = tabs[nextTabIndex]
      if (!nextTab || !nextTab.id) {
        log.error(`Cannot find tab by index="${nextTabIndex}".`)
        return
      }
      this.UPDATE_CURRENT_FILE(nextTab)
    },

    /**
     * Create a new untitled tab optional from a markdown string.
     *
     * @param {*} _ The store context - not used.
     * @param {{markdown?: string, selected?: boolean}} obj Optional markdown string
     * and whether the tab should become the selected tab (true if not set).
     */
    async NEW_UNTITLED_TAB({ markdown: markdownString, selected }) {
      if (selected == null) {
        selected = true
      }

      this.SHOW_TAB_VIEW(false)

      const preferencesStore = usePreferencesStore()
      const projectStore = useProjectStore()
      const { defaultEncoding, endOfLine } = preferencesStore

      // Check if today's date file exists in project folder
      const todayFilename = dayjs().format('M-D-YY')
      const projectPath = projectStore.projectTree?.pathname

      let shouldCreateUntitled = false

      if (projectPath) {
        try {
          const files = await window.fileUtils.readdir?.(projectPath) || []
          const todayFileExists = files.some(file => {
            const basename = window.path.basename(file, '.md')
            return basename === todayFilename || basename.startsWith(todayFilename + ' ')
          })

          if (todayFileExists) {
            // Find the actual file
            const existingFile = files.find(file => {
              const basename = window.path.basename(file, '.md')
              return basename === todayFilename || basename.startsWith(todayFilename + ' ')
            })

            if (existingFile) {
              const fullPath = window.path.join(projectPath, existingFile)

              // Show dialog
              const result = await window.electron.ipcRenderer.invoke('mt::show-message-box', {
                type: 'question',
                buttons: ['Open Today\'s File', 'Create New Untitled'],
                defaultId: 0,
                message: `A file for today (${todayFilename}) already exists.`,
                detail: 'Would you like to open the existing file or create a new untitled file?'
              })

              if (result.response === 0) {
                // Open existing file
                window.electron.ipcRenderer.send('mt::open-file', fullPath, {})
                return
              } else {
                // Create untitled
                shouldCreateUntitled = true
              }
            }
          }
        } catch (err) {
          log.error('Error checking for today\'s file:', err)
        }
      }

      let fileState
      if (shouldCreateUntitled) {
        // Create Untitled file
        fileState = deepClone(getBlankFileState(this.tabs, defaultEncoding, endOfLine, markdownString))
        fileState.filename = 'Untitled'
      } else {
        fileState = getBlankFileState(this.tabs, defaultEncoding, endOfLine, markdownString)
      }

      if (selected) {
        this.UPDATE_CURRENT_FILE(fileState)

        // Auto-save daily files immediately if we have a project path
        if (!shouldCreateUntitled && projectPath) {
          // Defer save to ensure the file and editor are fully initialized
          setTimeout(() => {
            sendFileToMain('mt::response-file-save', fileState, getOptionsFromState(fileState), projectPath)
          }, 500)
        }
      } else {
        this.tabs.push(fileState)
      }
    },

    /**
     * Create a new tab from the given markdown document.
     *
     * @param {*} _ The store context - not used.
     * @param {{markdownDocument: IMarkdownDocumentRaw, selected?: boolean}} obj The markdown document
     * and optional whether the tab should become the selected tab (true if not set).
     */
    NEW_TAB_WITH_CONTENT({ markdownDocument, options = {}, selected }) {
      if (!markdownDocument) {
        log.warn('Cannot create a file tab without a markdown document!')
        this.NEW_UNTITLED_TAB({})
        return
      }

      if (typeof selected === 'undefined') {
        selected = true
      }

      const { currentFile, tabs } = this
      const { pathname } = markdownDocument
      const existingTab = tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
      if (existingTab) {
        this.UPDATE_CURRENT_FILE(existingTab)
        return
      }

      let keepTabBarState = false
      if (currentFile) {
        const { isSaved, pathname } = currentFile
        if (isSaved && !pathname) {
          keepTabBarState = true
          this.FORCE_CLOSE_TAB(currentFile)
        }
      }

      if (!keepTabBarState) {
        this.SHOW_TAB_VIEW(false)
      }

      const { isMixedLineEndings } = markdownDocument
      const docState = createDocumentState(Object.assign(markdownDocument, options))
      docState.markdown = savedTextOf(docState, docState.markdown)
      // Muya re-parses the markdown and emits a 'change' event with its own
      // re-exported version. Suppress the false "unsaved" mark on that first event.
      docState._pendingMuyaRoundtrip = kindOfTab(docState) === 'markdown'

      if (selected) {
        this.UPDATE_CURRENT_FILE(docState)
      } else {
        this.tabs.push(docState)
      }
      // Every route that opens a file (navigator, recent files, Finder, File >
      // Open) comes through here, so a note that names its blog page is
      // paired however it was opened.
      this.BLOG_POST_ATTACH(this.tabs.find((t) => t.id === docState.id))
      // A LaTeX file is built when it opens, so that its PDF is there to show.
      // This costs nothing when the build folder is up to date.
      this.BUILD_LATEX(this.tabs.find((t) => t.id === docState.id))

      if (isMixedLineEndings) {
        const { filename, lineEnding } = markdownDocument
        this.pushTabNotification({
          tabId: docState.id,
          msg: i18n.global.t('store.editor.mixedLineEndingsNormalized', {
            name: filename,
            lineEnding: lineEnding.toUpperCase()
          })
        })
      }
    },

    SHOW_TAB_VIEW(always) {
      const { tabs } = this
      const layoutStore = useLayoutStore()
      if (always || tabs.length === 1) {
        layoutStore.SET_LAYOUT({ showTabBar: true })
        layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
      }
    },

    SET_SAVE_STATUS_WHEN_REMOVE({ pathname }) {
      this.tabs.forEach((f) => {
        if (f.pathname === pathname) {
          f.isSaved = false
        }
      })
    },

    // Content change from realtime preview editor and source code editor
    LISTEN_FOR_CONTENT_CHANGE({
      id,
      markdown,
      wordCount,
      cursor,
      muyaIndexCursor,
      history,
      toc,
      blocks
    }) {
      const preferencesStore = usePreferencesStore()
      const { autoSave } = preferencesStore
      const {
        id: currentId,
        filename,
        pathname,
        markdown: oldMarkdown
      } = this.currentFile

      if (!id) {
        throw new Error('Listen for document change but id was not set!')
      } else if (!currentId || this.tabs.length === 0) {
        return
      } else if (id === 'muya' && kindOfTab(this.currentFile) !== 'markdown') {
        // Muya is not shown for this tab and still holds another tab's
        // document; whatever it reports is not this file's text.
        return
      } else if (id !== 'muya' && currentId !== id) {
        for (const tab of this.tabs) {
          if (tab.id && tab.id === id) {
            const oldTabMarkdown = tab.markdown
            const newTabMarkdown = savedTextOf(tab, markdown)
            tab.markdown = newTabMarkdown
            if (cursor) tab.cursor = cursor
            if (history) tab.history = history
            tab.tocList = headingsOf(tab, newTabMarkdown, toc)
            // A commit for a non-current tab (e.g. source-code mode flushing its
            // pending edit on tab switch) still changes the buffer relative to
            // disk, so mark it dirty and schedule an autosave just like the
            // current-file path below. Without this the edit is silently lost.
            if (newTabMarkdown !== oldTabMarkdown) {
              tab.isSaved = false
              this.BUILD_LATEX_SOON(tab)
              if (tab.pathname && autoSave) {
                const options = getOptionsFromState(tab)
                this.HANDLE_AUTO_SAVE({
                  id: tab.id,
                  filename: tab.filename,
                  pathname: tab.pathname,
                  markdown: newTabMarkdown,
                  options
                })
              }
            }
            break
          }
        }
        return
      }

      markdown = savedTextOf(this.currentFile, markdown)
      this.currentFile.markdown = markdown

      this.currentFile.blocks = blocks || []

      // First change event after handing markdown to Muya is just its
      // import/export round-trip — clear the flag and skip dirty-marking below.
      const wasPendingRoundtrip = this.currentFile._pendingMuyaRoundtrip
      if (wasPendingRoundtrip) {
        this.currentFile._pendingMuyaRoundtrip = false
      }

      if (oldMarkdown.length === 0 && markdown.length === 1 && markdown[0] === '\n') {
        return
      }

      if (wordCount) {
        const previousSelection = this.currentFile.wordCount?.selection
        const incomingSelection = wordCount.selection
          ? normalizeSelectionWordCount(wordCount.selection)
          : normalizeSelectionWordCount(previousSelection)

        this.currentFile.wordCount = {
          ...wordCount,
          selection: incomingSelection
        }
      }
      if (cursor) this.currentFile.cursor = cursor
      if (muyaIndexCursor) this.currentFile.muyaIndexCursor = muyaIndexCursor
      if (history) this.currentFile.history = history
      // The WYSIWYG editor reports its headings; the source-code editor does
      // not, so read them from the text.
      const headings = headingsOf(this.currentFile, markdown, toc)
      if (!sameHeadings(headings, this.listToc)) {
        this.listToc = headings
      }
      this.currentFile.tocList = this.listToc

      if (markdown !== oldMarkdown && !wasPendingRoundtrip) {
        this.currentFile.isSaved = false
        this.BUILD_LATEX_SOON(this.currentFile)
        if (pathname && autoSave) {
          const options = getOptionsFromState(this.currentFile)
          this.HANDLE_AUTO_SAVE({
            id: currentId,
            filename,
            pathname,
            markdown,
            options
          })
        }
      }
    },

    /**
     * Build the LaTeX document a tab's text goes into, from what the editor
     * holds now (see latexBuilds.js). Nothing happens for a tab that no
     * LaTeX document reads.
     */
    BUILD_LATEX(tab) {
      if (!tab) return
      clearTimeout(liveBuildTimers.get(tab.id))
      liveBuildTimers.delete(tab.id)
      const targets = tabsToBuild(this.tabs, tab)
      if (!targets.length) return
      const unsaved = unsavedInputs(this.tabs)
      for (const target of targets) {
        window.electron.ipcRenderer.invoke('mt::latex-build', { tabId: target.id, pathname: target.pathname, unsaved })
      }
    },

    /** The same a moment after the last edit, so that the PDF follows the typing. */
    BUILD_LATEX_SOON(tab) {
      if (!tabsToBuild(this.tabs, tab).length) return
      const { id } = tab
      clearTimeout(liveBuildTimers.get(id))
      liveBuildTimers.set(
        id,
        setTimeout(() => this.BUILD_LATEX(this.tabs.find((t) => t.id === id)), LIVE_BUILD_DELAY_MS)
      )
    },

    HANDLE_AUTO_SAVE({ id, filename, pathname, markdown, options }) {
      if (!id || !pathname) {
        throw new Error('HANDLE_AUTO_SAVE: Invalid tab.')
      }

      const preferencesStore = usePreferencesStore()
      const projectStore = useProjectStore()
      const { autoSaveDelay } = preferencesStore

      if (autoSaveTimers.has(id)) {
        const timer = autoSaveTimers.get(id)
        clearTimeout(timer)
        autoSaveTimers.delete(id)
      }

      const timer = setTimeout(() => {
        autoSaveTimers.delete(id)

        const tab = this.tabs.find((t) => t.id === id)
        if (tab && !tab.isSaved) {
          sendFileToMain('mt::response-file-save', { id, filename, pathname, markdown }, options, getRootFolderFromState(projectStore))
        }
      }, autoSaveDelay)
      autoSaveTimers.set(id, timer)
    },

    SELECTION_CHANGE(changes) {
      const { start, end, selectionWordCount } = changes
      if (start.key === end.key && start.block.text) {
        const value = start.block.text.substring(start.offset, end.offset)
        this.currentFile.searchMatches = {
          matches: [],
          index: -1,
          value
        }
      }

      // Update wordCount with selection count
      this.UPDATE_SELECTION_WORD_COUNT(selectionWordCount || null)

      const { windowId } = global.marktext.env
      window.electron.ipcRenderer.send(
        'mt::editor-selection-changed',
        windowId,
        createApplicationMenuState(changes)
      )
    },

    UPDATE_SELECTION_WORD_COUNT(selectionWordCount) {
      if (!this.currentFile) {
        return
      }

      if (!this.currentFile.wordCount) {
        this.currentFile.wordCount = {
          paragraph: 0,
          word: 0,
          character: 0,
          all: 0,
          selection: createEmptySelectionWordCount()
        }
      }

      this.currentFile.wordCount.selection = normalizeSelectionWordCount(selectionWordCount)
    },

    SELECTION_FORMATS(formats) {
      const { windowId } = global.marktext.env
      window.electron.ipcRenderer.send(
        'mt::update-format-menu',
        windowId,
        createSelectionFormatState(formats)
      )
    },

    EXPORT({ type, content, pageOptions }) {
      if (!hasKeys(this.currentFile)) return

      let title = ''
      const { listToc } = this
      if (listToc && listToc.length > 0) {
        let headerRef = listToc[0]
        const len = Math.min(listToc.length, 6)
        for (let i = 1; i < len; ++i) {
          if (headerRef.lvl === 1) break
          const header = listToc[i]
          if (headerRef.lvl > header.lvl) {
            headerRef = header
          }
        }
        title = headerRef.content
      }

      const { filename, pathname } = this.currentFile
      window.electron.ipcRenderer.send('mt::response-export', {
        type,
        title,
        content,
        filename,
        pathname,
        pageOptions
      })
    },

    LISTEN_FOR_EXPORT_SUCCESS() {
      ipc.subscribe('mt::export-success', (_, { filePath }) => {
        notice
          .notify({
            title: i18n.global.t('store.editor.exportSuccessTitle'),
            message: i18n.global.t('store.editor.exportSuccessMessage', {
              name: window.path.basename(filePath)
            }),
            showConfirm: true
          })
          .then(() => {
            window.electron.shell.showItemInFolder(filePath)
          })
      })
    },

    PRINT_RESPONSE() {
      window.electron.ipcRenderer.send('mt::response-print')
    },

    LISTEN_FOR_PRINT_SERVICE_CLEARUP() {
      ipc.subscribe('mt::print-service-clearup', () => {
        bus.emit('print-service-clearup')
      })
    },

    LISTEN_FOR_SET_LINE_ENDING() {
      ipc.subscribe('mt::set-line-ending', (_, lineEnding) => {
        const { lineEnding: oldLineEnding } = this.currentFile
        if (lineEnding !== oldLineEnding) {
          this.currentFile.lineEnding = lineEnding
          this.currentFile.adjustLineEndingOnSave = lineEnding !== 'lf'
          // The new line ending only exists in memory until the next save, so
          // flag the file dirty rather than clobbering the existing save state.
          this.currentFile.isSaved = false
          this.UPDATE_LINE_ENDING_MENU()
        }
      })
    },

    LISTEN_FOR_SET_ENCODING() {
      ipc.subscribe('mt::set-file-encoding', (_, encodingName) => {
        const { encoding } = this.currentFile.encoding
        if (encoding !== encodingName) {
          this.currentFile.encoding.encoding = encodingName
          this.currentFile.encoding.isBom = false
          // The new encoding only exists in memory until the next save.
          this.currentFile.isSaved = false
        }
      })
    },

    LISTEN_FOR_SET_FINAL_NEWLINE() {
      ipc.subscribe('mt::set-final-newline', (_, value) => {
        const { trimTrailingNewline } = this.currentFile
        if (trimTrailingNewline !== value) {
          this.currentFile.trimTrailingNewline = value
          // The new final-newline setting only exists in memory until the next save.
          this.currentFile.isSaved = false
        }
      })
    },

    LISTEN_FOR_FILE_CHANGE() {
      const preferencesStore = usePreferencesStore()
      ipc.subscribe('mt::update-file', (_, { type, change }) => {
        const { tabs, currentFile } = this
        const { pathname } = change
        const tab = tabs.find((t) => window.fileUtils.isSamePathSync(t.pathname, pathname))
        if (tab) {
          const { id, isSaved, filename } = tab
          switch (type) {
            case 'unlink': {
              tab.isSaved = false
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
              const { autoSave } = preferencesStore
              const isCurrentTab =
                currentFile.id === id ||
                window.fileUtils.isSamePathSync(currentFile.pathname || '', pathname)

              if (isCurrentTab && isSaved) {
                this.clearTabNotifications(id, 'file_changed')
                this.loadChange(change)
                return
              }

              if (autoSave) {
                if (autoSaveTimers.has(id)) {
                  const timer = autoSaveTimers.get(id)
                  clearTimeout(timer)
                  autoSaveTimers.delete(id)
                }

                if (isSaved) {
                  this.clearTabNotifications(id, 'file_changed')
                  this.loadChange(change)
                  return
                }
              }

              tab.isSaved = false
              this.pushTabNotification({
                tabId: id,
                msg: i18n.global.t('store.editor.fileChangedOnDisk', { name: filename }),
                showConfirm: true,
                exclusiveType: 'file_changed',
                action: (status) => {
                  if (status) {
                    this.loadChange(change)
                  }
                }
              })
              break
            }
            default:
              log.error(`LISTEN_FOR_FILE_CHANGE: Invalid type "${type}"`)
          }
        } else {
          log.error(`LISTEN_FOR_FILE_CHANGE: Cannot find tab for path "${pathname}".`)
        }
      })
    },

    ASK_FOR_IMAGE_PATH() {
      return window.electron.ipcRenderer.sendSync('mt::ask-for-image-path')
    },

    LISTEN_WINDOW_ZOOM() {
      const preferencesStore = usePreferencesStore()
      ipc.subscribe('mt::window-zoom', (_, zoomFactor) => {
        zoomFactor = Number.parseFloat(zoomFactor.toFixed(3))
        const { zoom } = preferencesStore
        if (zoom !== zoomFactor) {
          preferencesStore.SET_SINGLE_PREFERENCE({ type: 'zoom', value: zoomFactor })
        }
        window.electron.webFrame.setZoomFactor(zoomFactor)
      })
    },

    LISTEN_FOR_RELOAD_IMAGES() {
      ipc.subscribe('mt::invalidate-image-cache', () => {
        bus.emit('invalidate-image-cache')
      })
    },

    LISTEN_FOR_CONTEXT_MENU() {
      // General context menu
      ipc.subscribe('mt::cm-copy-as-markdown', () => {
        bus.emit('copyAsMarkdown', 'copyAsMarkdown')
      })
      ipc.subscribe('mt::cm-copy-as-html', () => {
        bus.emit('copyAsHtml', 'copyAsHtml')
      })
      ipc.subscribe('mt::cm-paste-as-plain-text', () => {
        bus.emit('pasteAsPlainText', 'pasteAsPlainText')
      })
      ipc.subscribe('mt::cm-insert-paragraph', (_, location) => {
        bus.emit('insertParagraph', location)
      })
    },

    TEAR_DOWN_IPC() {
      ipc.tearDown()
    }
  }
})

// ----------------------------------------------------------------------------

/**
 * Return the opened root folder or an empty string.
 *
 * @param {object} projectStore The project store instance.
 */
const getRootFolderFromState = (projectStore) => {
  if (projectStore && projectStore.activeItem && projectStore.activeItem.pathname) {
    const { activeItem } = projectStore
    if (activeItem.isDirectory) {
      return activeItem.pathname
    }
    if (activeItem.isFile) {
      return window.path.dirname(activeItem.pathname)
    }
  }

  const openedFolder = projectStore?.projectTree
  if (openedFolder && openedFolder.pathname) {
    return openedFolder.pathname
  }

  return ''
}

/**
 * The text of a tab as it is saved. A Markdown file's final newlines follow
 * the tab's setting; any other file is saved exactly as it is in the editor.
 */
const savedTextOf = (tab, text) =>
  kindOfTab(tab) === 'markdown' ? adjustTrailingNewlines(text, tab.trimTrailingNewline) : text

/**
 * The headings of a tab's text: the ones the editor reported, or, for
 * Markdown edited as source, the ones read from the text.
 */
const headingsOf = (tab, text, reported) => {
  if (Array.isArray(reported)) return reported
  return kindOfTab(tab) === 'markdown' ? headingsFromMarkdown(text) : []
}

/**
 * Trim the final newlines according `trimTrailingNewlineOption`.
 *
 * @param {string} markdown The text to trim.
 * @param {*} trimTrailingNewlineOption The option how we should trim the final newlines.
 */
const adjustTrailingNewlines = (markdown, trimTrailingNewlineOption) => {
  // An empty document is an empty file, whatever the file's newlines were.
  if (/^\n*$/.test(markdown || '')) {
    return ''
  }

  switch (trimTrailingNewlineOption) {
    // Trim trailing newlines.
    case 0: {
      return trimTrailingNewlines(markdown)
    }
    // Ensure single trailing newline.
    case 1: {
      // Muya will always add a final new line to the markdown text. Check first whether
      // only one newline exist to prevent copying the string.
      const lastIndex = markdown.length - 1
      if (markdown[lastIndex] === '\n') {
        if (markdown.length === 1) {
          // Just return nothing because adding a final new line makes no sense.
          return ''
        } else if (markdown[lastIndex - 1] !== '\n') {
          return markdown
        }
      }

      // Otherwise trim trailing newlines and add one.
      markdown = trimTrailingNewlines(markdown)
      if (markdown.length === 0) {
        // Just return nothing because adding a final new line makes no sense.
        return ''
      }
      return markdown + '\n'
    }
    // Disabled, use text as it is.
    default:
      return markdown
  }
}

/**
 * Trim trailing newlines from `text`.
 *
 * @param {string} text The text to trim.
 */
const trimTrailingNewlines = (text) => {
  return text.replace(/[\r?\n]+$/, '')
}

const createEmptySelectionWordCount = () => ({
  paragraph: 0,
  word: 0,
  character: 0,
  all: 0
})

const normalizeSelectionWordCount = (selection) => {
  const empty = createEmptySelectionWordCount()
  if (!selection || typeof selection !== 'object') {
    return empty
  }

  return {
    paragraph: typeof selection.paragraph === 'number' ? selection.paragraph : empty.paragraph,
    word: typeof selection.word === 'number' ? selection.word : empty.word,
    character: typeof selection.character === 'number' ? selection.character : empty.character,
    all: typeof selection.all === 'number' ? selection.all : empty.all
  }
}

/**
 * Creates a object that contains the application menu state.
 *
 * @param {*} selection The selection.
 * @returns A object that represents the application menu state.
 */
const createApplicationMenuState = ({ start, end, affiliation }) => {
  const state = {
    isDisabled: false,
    // Whether multiple lines are selected.
    isMultiline: start.key !== end.key,
    // List information - a list must be selected.
    isLooseListItem: false,
    isTaskList: false,
    // Whether the selection is code block like (math, html or code block).
    isCodeFences: false,
    // Whether a code block line is selected.
    isCodeContent: false,
    // Whether the selection contains a table.
    isTable: false,
    // Contains keys about the selection type(s) (string, boolean) like "ul: true".
    affiliation: {}
  }
  const { isMultiline } = state

  // Get code block information from selection.
  if (
    (start.block.functionType === 'cellContent' && end.block.functionType === 'cellContent') ||
    (start.type === 'span' && start.block.functionType === 'codeContent') ||
    (end.type === 'span' && end.block.functionType === 'codeContent')
  ) {
    // A code block like block is selected (code, math, ...).
    state.isCodeFences = true

    // A code block line is selected.
    if (start.block.functionType === 'codeContent' || end.block.functionType === 'codeContent') {
      state.isCodeContent = true
    }
  }

  // Query list information.
  if (affiliation.length >= 1 && /ul|ol/.test(affiliation[0].type)) {
    const listBlock = affiliation[0]
    state.affiliation[listBlock.type] = true
    state.isLooseListItem = listBlock.children[0].isLooseListItem
    state.isTaskList = listBlock.listType === 'task'
  } else if (affiliation.length >= 3 && affiliation[1].type === 'li') {
    const listItem = affiliation[1]
    const listType = listItem.listItemType === 'order' ? 'ol' : 'ul'
    state.affiliation[listType] = true
    state.isLooseListItem = listItem.isLooseListItem
    state.isTaskList = listItem.listItemType === 'task'
  }

  // Search with block depth 3 (e.g. "ul -> li -> p" where p is the actually paragraph inside the list (item)).
  for (const b of affiliation.slice(0, 3)) {
    if (b.type === 'pre' && b.functionType) {
      if (/frontmatter|html|multiplemath|code$/.test(b.functionType)) {
        state.isCodeFences = true
        state.affiliation[b.functionType] = true
      }
      break
    } else if (b.type === 'figure' && b.functionType) {
      if (b.functionType === 'table') {
        state.isTable = true
        state.isDisabled = true
      }
      break
    } else if (isMultiline && /^h{1,6}$/.test(b.type)) {
      // Multiple block elements are selected.
      state.affiliation = {}
      break
    } else {
      if (!state.affiliation[b.type]) {
        state.affiliation[b.type] = true
      }
    }
  }

  // Clean up
  if (Object.getOwnPropertyNames(state.affiliation).length >= 2 && state.affiliation.p) {
    delete state.affiliation.p
  }
  if ((state.affiliation.ul || state.affiliation.ol) && state.affiliation.li) {
    delete state.affiliation.li
  }
  return state
}

/**
 * Creates a object that contains the formats selection state.
 *
 * @param {*} formats The selection formats.
 * @returns A object that represents the formats menu state.
 */
const createSelectionFormatState = (formats) => {
  const state = {}
  for (const item of formats) {
    state[item.type] = true
  }
  return state
}
