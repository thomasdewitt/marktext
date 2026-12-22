import log from 'electron-log'
import bus from '../bus'
import { hasKeys } from '../util'
import { createDocumentState, getBlankFileState, nextDatedName } from './help'
import notice from '../services/notification'
import {
  FileEncodingCommand,
  LineEndingCommand,
  QuickOpenCommand
} from '../commands'
import { defineStore } from 'pinia'
import { usePreferencesStore } from './preferences'
import { useProjectStore } from './project'
import { useLayoutStore } from './layout'
import { useMainStore } from '.'
import { useNavigatorStore } from './navigator'
import { i18n } from '../i18n'
import { askForNewDocument } from '../util/newDocument'
import { forgetTab as forgetBlogPostTab } from '../components/blogPost/pairing'
import { ipc } from './documents/ipc'
import { blogPostActions } from './documents/blogPost'
import { cancelLiveBuild, latexActions } from './documents/latex'
import { notificationActions } from './documents/notifications'
import { onDiskActions } from './documents/onDisk'
import { cancelAutoSave, isSavedSoon, markUnsaved, savingActions } from './documents/saving'

// The open documents. Here are the tabs: opening, showing, ordering and closing
// them, and the news of the editor and the menus about the one in front. The
// rest of what happens to a document is in documents/, by subject.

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
    ...notificationActions,
    ...savingActions,
    ...onDiskActions,
    ...blogPostActions,
    ...latexActions,

    /** Start listening to the main process, once per window. */
    LISTEN() {
      this.LISTEN_SCREEN_SHOT()
      this.LISTEN_FOR_CLOSE()
      this.LISTEN_FOR_MOVE_TO()
      this.LISTEN_FOR_SAVE()
      this.LISTEN_FOR_SET_PATHNAME()
      this.LISTEN_FOR_LATEX_BUILDS()
      this.LISTEN_FOR_BOOTSTRAP_WINDOW()
      this.LISTEN_FOR_RENAME()
      this.LISTEN_FOR_SET_LINE_ENDING()
      this.LISTEN_FOR_SET_ENCODING()
      this.LISTEN_FOR_NEW_TAB()
      this.LISTEN_FOR_CLOSE_TAB()
      this.LISTEN_FOR_TAB_CYCLE()
      this.LISTEN_FOR_SWITCH_TABS()
      this.LISTEN_FOR_PRINT_SERVICE_CLEARUP()
      this.LISTEN_FOR_EXPORT_SUCCESS()
      this.LISTEN_FOR_FILE_CHANGE()
      this.LISTEN_FOR_BLOG_POST()
      this.LISTEN_WINDOW_ZOOM()
      this.LISTEN_FOR_RELOAD_IMAGES()
      this.LISTEN_FOR_CONTEXT_MENU()
    },

    LISTEN_SCREEN_SHOT() {
      ipc.subscribe('mt::screenshot-captured', () => {
        bus.emit('screenshot-captured')
      })
    },

    SEARCH(searchMatches) {
      // A fresh object each time, so the find bar's counter follows every search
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

    UPDATE_CURRENT_FILE(currentFile) {
      const oldCurrentFile = this.currentFile
      if (!oldCurrentFile.id || oldCurrentFile.id !== currentFile.id) {
        const { id, markdown, pathname } = currentFile
        window.DIRNAME = pathname ? window.path.dirname(pathname) : ''
        this.currentFile = currentFile
        bus.emit('file-changed', { id, markdown })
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

      // At once: their shortcuts can be pressed as soon as there is a window.
      bus.emit('cmd::register-command', new FileEncodingCommand(this))
      bus.emit('cmd::register-command', new QuickOpenCommand({ editor: this, project: projectStore }))
      bus.emit('cmd::register-command', new LineEndingCommand(this))
      bus.emit('cmd::sort-commands')
      window.electron.ipcRenderer.send('mt::request-keybindings')

      ipc.subscribe('mt::bootstrap-editor', (_, config) => {
        const {
          addBlankTab,
          markdownList,
          lineEnding,
          sideBarVisibility,
          tabBarVisibility,
          sourceCodeModeEnabled
        } = config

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

      // File > New from Template
      ipc.subscribe('mt::ask-new-document', (_, templateId) => {
        askForNewDocument(templateId)
      })
    },

    LISTEN_FOR_CLOSE_TAB() {
      ipc.subscribe('mt::editor-close-tab', () => {
        const file = this.currentFile
        if (!hasKeys(file)) return
        this.CLOSE_TAB(file)
      })
      // The answer to the question about a tab's unsaved changes.
      ipc.subscribe('mt::force-close-tabs-by-id', (_, tabIds) => {
        this.CLOSE_TABS(tabIds)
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

    /** Close a tab without asking about unsaved changes. */
    FORCE_CLOSE_TAB(file) {
      this.CLOSE_TABS([file.id])
    },

    /**
     * Close tabs without asking: every tab goes by this road, so nothing kept
     * for one outlives it. When the tab in front goes, the next one that stays
     * comes to the front, or else the one before it.
     */
    CLOSE_TABS(tabIds) {
      const closing = this.tabs.filter((tab) => tabIds.includes(tab.id))
      if (!closing.length) return
      const stays = (tab) => !tabIds.includes(tab.id)
      const isFrontClosing = tabIds.includes(this.currentFile.id)
      const front = this.tabs.findIndex((tab) => tab.id === this.currentFile.id)
      const next = this.tabs.slice(front).find(stays) || this.tabs.slice(0, front).findLast(stays)

      this.tabs = this.tabs.filter(stays)
      for (const tab of closing) {
        cancelAutoSave(tab.id)
        cancelLiveBuild(tab.id)
        forgetBlogPostTab(tab.id)
        if (tab.pathname) {
          // The navigator showed this file's headings from the tab; from now on
          // it has to read them from disk again.
          useNavigatorStore().forgetHeadings(tab.pathname)
          // Another tab can have the same file, after a Save As onto it.
          if (!this.tabs.some((other) => other.pathname === tab.pathname)) {
            window.electron.ipcRenderer.send('mt::window-tab-closed', tab.pathname)
          }
        }
      }

      // Unsaved text of a LaTeX document that is gone: the PDF is built again
      // from what is left, once per document.
      const roots = new Set(closing.filter((tab) => !tab.isSaved && tab.latex && tab.latex.root).map((tab) => tab.latex.root))
      for (const root of roots) this.BUILD_LATEX(this.tabs.find((tab) => tab.latex && tab.latex.root === root))

      // A document without a tab left is not watched any more.
      const rootsLeft = new Set(this.tabs.map((tab) => tab.latex && tab.latex.root))
      const rootsGone = new Set(closing.map((tab) => tab.latex && tab.latex.root).filter((root) => root && !rootsLeft.has(root)))
      for (const root of rootsGone) window.electron.ipcRenderer.send('mt::latex-unwatch', root)

      if (!isFrontClosing) return
      if (next) {
        this.UPDATE_CURRENT_FILE(next)
      } else {
        this.currentFile = {}
        this.listToc = []
        window.DIRNAME = ''
      }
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

      // Today's note, named M-D-YY, or "M-D-YY 2", "M-D-YY 3", ... when the open folder
      // (or an unsaved tab) already has that name. It is saved into the open
      // folder at once.
      const projectPath = projectStore.projectTree?.pathname
      const taken = new Set(this.tabs.filter((tab) => tab.pathname === '').map((tab) => tab.filename))
      if (projectPath) {
        try {
          for (const file of await window.fileUtils.readdir(projectPath)) {
            taken.add(file.replace(/\.\w+$/, ''))
          }
        } catch (err) {
          log.error('Cannot list the open folder for today\'s note:', err)
        }
      }
      const fileState = getBlankFileState(this.tabs, defaultEncoding, endOfLine, markdownString)
      fileState.filename = nextDatedName(taken)

      if (selected) {
        this.UPDATE_CURRENT_FILE(fileState)

        // Auto-save daily files immediately if we have a project path
        if (projectPath) {
          // Defer save to ensure the file and editor are fully initialized
          setTimeout(() => {
            // Unless the tab was closed, or the note saved, by then.
            const tab = this.tabs.find((t) => t.id === fileState.id)
            if (tab && !tab.pathname) this.SAVE(tab, projectPath)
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

      const docState = createDocumentState(Object.assign(markdownDocument, options))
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

      if (markdownDocument.isMixedLineEndings) this.NOTE_MIXED_LINE_ENDINGS(docState)
    },

    SHOW_TAB_VIEW(always) {
      const { tabs } = this
      const layoutStore = useLayoutStore()
      if (always || tabs.length === 1) {
        layoutStore.SET_LAYOUT({ showTabBar: true })
        layoutStore.DISPATCH_LAYOUT_MENU_ITEMS()
      }
    },

    /**
     * The editor's news of a tab: its text after an edit, and, a moment
     * later, what was read from the whole text (word count, headings).
     */
    LISTEN_FOR_CONTENT_CHANGE({ id, markdown, wordCount, toc }) {
      if (!id) throw new Error('Listen for document change but id was not set!')
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      const isCurrent = tab.id === this.currentFile.id

      const changed = markdown !== tab.markdown
      tab.markdown = markdown
      if (wordCount) {
        tab.wordCount = { ...wordCount, selection: tab.wordCount ? tab.wordCount.selection : null }
      }
      if (Array.isArray(toc)) {
        tab.tocList = toc
        // The sidebar redraws when the list is replaced, so only when it differs.
        if (isCurrent && !sameHeadings(toc, this.listToc)) this.listToc = toc
      }

      if (changed) {
        markUnsaved(tab)
        // Saved in a moment, it is built then.
        if (!isSavedSoon(tab)) this.BUILD_LATEX_SOON(tab)
        this.BLOG_POST_SHOW_SOON(tab)
        if (tab.pathname && usePreferencesStore().autoSave) this.AUTO_SAVE_SOON(tab)
      }
    },

    /** The counts of the selected text of the tab in front, or null with nothing selected. */
    UPDATE_SELECTION_WORD_COUNT(selection) {
      if (this.currentFile && this.currentFile.wordCount) this.currentFile.wordCount.selection = selection || null
    },

    /**
     * Tell the application menu what is in force at the selection, to tick
     * its items: the Format menu's and the Paragraph menu's names.
     */
    SELECTION_MENUS({ formats, paragraphs }) {
      const { windowId } = global.marktext.env
      const ticked = (names) => Object.fromEntries(names.map((name) => [name, true]))
      window.electron.ipcRenderer.send('mt::update-format-menu', windowId, ticked(formats))
      window.electron.ipcRenderer.send('mt::update-paragraph-menu', windowId, ticked(paragraphs))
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
          // The new line ending only exists in memory until the next save.
          markUnsaved(this.currentFile)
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
          markUnsaved(this.currentFile)
        }
      })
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
    },

    TEAR_DOWN_IPC() {
      ipc.tearDown()
    }
  }
})
