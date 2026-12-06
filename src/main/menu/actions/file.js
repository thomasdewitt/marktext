import { rename as fsRename } from 'fs-extra'
import path from 'path'
import { BrowserWindow, app, dialog, shell, ipcMain } from 'electron'
import log from 'electron-log'
import { isDirectory, isFile, exists } from 'common/filesystem'
import { MARKDOWN_EXTENSIONS, isMarkdownFile } from 'common/filesystem/paths'
import { checkUpdates, userSetting } from './marktext'
import { showTabBar } from './view'
import { COMMANDS } from '../../commands'
import { EXTENSION_HASN, PANDOC_EXTENSIONS, URL_REG } from '../../config'
import { normalizeAndResolvePath, writeFile } from '../../filesystem'
import { writeMarkdownFile } from '../../filesystem/markdown'
import { getPath, getRecommendTitleFromMarkdownString } from '../../utils'
import pandoc from '../../utils/pandoc'
import { t } from '../../i18n'
import { applyPostAssets, findSiblingPostAssets } from '../../filesystem/blogPostAssets'
import { readBlogHtml } from '../../filesystem/blogPostFrontMatter'
import { createNote, createPage, pairNote, readNote, syncPage } from '../../filesystem/blogPostSync'

// TODO(refactor): "save" and "save as" should be moved to the editor window (editor.js) and
// the renderer should communicate only with the editor window for file relevant stuff.
// E.g. "mt::save-tabs" --> "mt::window-save-tabs$wid:<windowId>"

// IPC sends from save handlers can land after the user has already closed
// the window; guard webContents.send to avoid throwing on a destroyed
// BrowserWindow.
const safeSend = (win, ...args) => {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(...args)
  }
}

// The recommend title comes from the first markdown heading (see
// getRecommendTitleFromMarkdownString) and is completely unsanitized: it may
// contain path separators like "/" or "\" which would make path.join() escape
// the project folder into arbitrary (auto-created) subdirectories. Reduce it to
// a single, safe filename component.
const sanitizeRecommendFilename = (name) => {
  const cleaned = String(name || '')
    .replace(/[/\\]+/g, '-') // no path separators
    .replace(/^\.+/, '') // no leading dots (hidden/relative paths)
    .trim()
  return cleaned || 'Untitled'
}

const getExportExtensionFilter = (type) => {
  if (type === 'pdf') {
    return [
      {
        name: 'Portable Document Format',
        extensions: ['pdf']
      }
    ]
  } else if (type === 'styledHtml' || type === 'blogPost') {
    return [
      {
        name: 'Hypertext Markup Language',
        extensions: ['html']
      }
    ]
  }

  // Allow all extensions.
  return undefined
}

const getPdfPageOptions = (options) => {
  if (!options) {
    return {}
  }

  const { pageSize, pageSizeWidth, pageSizeHeight, isLandscape } = options
  if (pageSize === 'custom' && pageSizeWidth && pageSizeHeight) {
    return {
      // Note: mm to microns
      pageSize: { height: pageSizeHeight * 1000, width: pageSizeWidth * 1000 },
      landscape: !!isLandscape
    }
  } else {
    return { pageSize, landscape: !!isLandscape }
  }
}

// Handle the export response from renderer process.
const handleResponseForExport = async (e, { type, content, pathname, title, pageOptions }) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const extension = EXTENSION_HASN[type]
  const dirname = pathname ? path.dirname(pathname) : getPath('documents')
  let nakedFilename = pathname ? path.basename(pathname, '.md') : title
  if (!nakedFilename) {
    nakedFilename = 'Untitled'
  }

  const defaultPath = path.join(dirname, `${nakedFilename}${extension}`)
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    defaultPath,
    filters: getExportExtensionFilter(type)
  })

  if (filePath && !canceled) {
    try {
      if (type === 'pdf') {
        const options = { printBackground: true }
        Object.assign(options, getPdfPageOptions(pageOptions))
        const data = await win.webContents.printToPDF(options)
        removePrintServiceFromWindow(win)
        await writeFile(filePath, data, extension, 'binary')
      } else {
        if (!content) {
          throw new Error('No HTML content found.')
        }
        if (type === 'blogPost') {
          content = applyPostAssets(content, await findSiblingPostAssets(filePath))
        }
        await writeFile(filePath, content, extension, 'utf8')
      }
      win.webContents.send('mt::export-success', { type, filePath })
    } catch (err) {
      log.error('Error while exporting:', err)
      const ERROR_MSG = err.message || `Error happened when export ${filePath}`
      win.webContents.send('mt::show-notification', {
        title: 'Export failure',
        type: 'error',
        message: ERROR_MSG
      })
    }
  } else {
    // User canceled save dialog
    if (type === 'pdf') {
      removePrintServiceFromWindow(win)
    }
  }
}

const handleResponseForPrint = async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  win.webContents.print({ printBackground: true }, () => {
    removePrintServiceFromWindow(win)
  })
}

// A note was just written. If it is paired with a blog page (it has
// `blog_html` in its front matter), the renderer renders the body from
// exactly this text and asks for the page to be updated (mt::blog-post-sync
// below). Working from the written text rather than the editor's state means
// it also works in source-code mode and for every save route (save, save
// all, auto-save, save before close).
const notifyBlogPostNoteSaved = (win, id, pathname, markdown) => {
  // The text goes along only when it names a page; null tells the renderer
  // the note is not (or no longer) paired.
  safeSend(win, 'mt::blog-post-note-saved', {
    id,
    pathname,
    markdown: readBlogHtml(markdown) ? markdown : null
  })
}

// Exported for testing; production callers go through the ipcMain handlers
// registered below.
export const handleResponseForSave = async (e, id, filename, pathname, markdown, options, defaultPath) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
  if (!recommendFilename) {
    recommendFilename = filename || 'Untitled'
  }

  // If the file doesn't exist on disk add it to the recently used documents later
  // and execute file from filesystem watcher for a short time. The file may exists
  // on disk nevertheless but is already tracked by MarkText.
  const alreadyTracked = !!pathname

  let filePath = pathname

  if (!filePath) {
    const safeName = sanitizeRecommendFilename(recommendFilename)

    // Auto-save to the open project folder without a dialog, but ONLY when doing
    // so won't silently clobber an existing file. If the target already exists,
    // fall through to the save dialog so the user can confirm or pick another
    // name instead of destroying the prior file's content with no prompt.
    let autoSavePath = null
    if (defaultPath && await exists(defaultPath)) {
      const candidate = path.join(defaultPath, `${safeName}.md`)
      if (!(await exists(candidate))) {
        autoSavePath = candidate
      }
    }

    if (autoSavePath) {
      filePath = autoSavePath
    } else {
      const { filePath: dialogPath, canceled } = await dialog.showSaveDialog(win, {
        defaultPath: path.join(defaultPath || getPath('documents'), `${safeName}.md`)
      })

      if (dialogPath && !canceled) {
        filePath = dialogPath
      }
    }
  }

  // Save dialog canceled by user - no error.
  if (!filePath) {
    return Promise.resolve()
  }

  filePath = path.resolve(filePath)
  const extension = path.extname(filePath) || '.md'
  filePath = !filePath.endsWith(extension) ? (filePath += extension) : filePath

  return writeMarkdownFile(filePath, markdown, options)
    .then(() => {
      notifyBlogPostNoteSaved(win, id, filePath, markdown)
      if (!alreadyTracked) {
        // This tab wasn't tracking a file before
        ipcMain.emit('window-add-file-path', win.id, filePath)
        ipcMain.emit('menu-add-recently-used', filePath)

        const filename = path.basename(filePath)
        safeSend(win, 'mt::set-pathname', { id, pathname: filePath, filename })

        // Tell watcher to ignore change event
        ipcMain.emit('window-file-saved', win.id, filePath)
      } else {
        // File was already being tracked
        ipcMain.emit('window-file-saved', win.id, filePath)
        safeSend(win, 'mt::tab-saved', id)
      }
      return id
    })
    .catch((err) => {
      log.error('Error while saving:', err)
      safeSend(win, 'mt::tab-save-failure', id, err.message)
    })
}

const showUnsavedFilesMessage = async (win, files) => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [t('dialog.save'), t('dialog.dontSave'), t('dialog.cancel')],
    defaultId: 0,
    message: t('dialog.saveChanges', {
      count: files.length,
      type: files.length === 1 ? t('dialog.file') : t('dialog.files'),
      files: files.map((f) => f.filename).join('\n')
    }),
    detail: t('dialog.changesWillBeLost'),
    cancelId: 2,
    noLink: true
  })

  switch (response) {
    case 0:
      return { needSave: true }
    case 1:
      return { needSave: false }
    default:
      return null
  }
}

const noticePandocNotFound = (win) => {
  return win.webContents.send('mt::pandoc-not-exists', {
    title: t('dialog.importWarning'),
    type: 'warning',
    message: t('dialog.installPandoc'),
    time: 10000
  })
}

const openPandocFile = async (windowId, pathname) => {
  try {
    const converter = pandoc(pathname, 'markdown')
    const data = await converter()
    ipcMain.emit('app-open-markdown-by-id', windowId, data)
  } catch (err) {
    log.error('Error while converting file:', err)
  }
}

const removePrintServiceFromWindow = (win) => {
  // remove print service content and restore GUI
  win.webContents.send('mt::print-service-clearup')
}

// --- events -----------------------------------

ipcMain.on('mt::save-tabs', async (e, unsavedFiles) => {
  try {
    await Promise.all(
      unsavedFiles.map((file) =>
        handleResponseForSave(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath
        )
      )
    )
  } catch (err) {
    log.error(err)
  }
})

ipcMain.on('mt::save-and-close-tabs', async (e, unsavedFiles) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!userResult) {
    return
  }

  const { needSave } = userResult
  if (needSave) {
    try {
      const arr = await Promise.all(
        unsavedFiles.map((file) =>
          handleResponseForSave(
            e,
            file.id,
            file.filename,
            file.pathname,
            file.markdown,
            file.options,
            file.defaultPath
          )
        )
      )
      const tabIds = arr.filter((id) => id != null)
      safeSend(win, 'mt::force-close-tabs-by-id', tabIds)
    } catch (err) {
      log.error('Error while save all:', err)
    }
  } else {
    const tabIds = unsavedFiles.map((f) => f.id)
    safeSend(win, 'mt::force-close-tabs-by-id', tabIds)
  }
})

ipcMain.on(
  'mt::response-file-save-as',
  async (e, id, filename, pathname, markdown, options, defaultPath) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    let recommendFilename = getRecommendTitleFromMarkdownString(markdown)
    if (!recommendFilename) {
      recommendFilename = filename || 'Untitled'
    }

    // If the file doesn't exist on disk add it to the recently used documents later
    // and execute file from filesystem watcher for a short time. The file may exists
    // on disk nevertheless but is already tracked by MarkText.
    const alreadyTracked = !!pathname

    let { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath:
        pathname || path.join(defaultPath || getPath('documents'), `${recommendFilename}.md`)
    })

    if (filePath && !canceled) {
      filePath = path.resolve(filePath)

      // `writeMarkdownFile` appends `.md` on disk when the chosen name has no
      // extension. Mirror that here so the tab pathname, filesystem watcher,
      // and recently-used entry all point at the file that is actually written
      // instead of the extension-less name the save dialog returned.
      if (!path.extname(filePath)) {
        filePath = `${filePath}.md`
      }

      writeMarkdownFile(filePath, markdown, options)
        .then(() => {
          notifyBlogPostNoteSaved(win, id, filePath, markdown)
          if (!alreadyTracked) {
            ipcMain.emit('window-add-file-path', win.id, filePath)
            ipcMain.emit('menu-add-recently-used', filePath)

            const filename = path.basename(filePath)
            safeSend(win, 'mt::set-pathname', { id, pathname: filePath, filename })

            // Tell watcher to ignore change event
            ipcMain.emit('window-file-saved', win.id, filePath)
          } else if (pathname !== filePath) {
            // Update window file list and watcher.
            ipcMain.emit('window-change-file-path', win.id, filePath, pathname)

            const filename = path.basename(filePath)
            safeSend(win, 'mt::set-pathname', { id, pathname: filePath, filename })

            // Tell watcher to ignore change event for the new path
            ipcMain.emit('window-file-saved', win.id, filePath)
          } else {
            ipcMain.emit('window-file-saved', win.id, filePath)
            safeSend(win, 'mt::tab-saved', id)
          }
        })
        .catch((err) => {
          log.error('Error while save as:', err)
          safeSend(win, 'mt::tab-save-failure', id, err.message)
        })
    }
  }
)

ipcMain.on('mt::close-window-confirm', async (e, unsavedFiles) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const userResult = await showUnsavedFilesMessage(win, unsavedFiles)
  if (!userResult) {
    return
  }

  const { needSave } = userResult
  if (!needSave) {
    ipcMain.emit('window-close-by-id', win.id)
    return
  }

  // handleResponseForSave resolves to the tab id on success and to
  // undefined on either a save error (caught and reported via
  // mt::tab-save-failure) or a canceled save-as dialog. We must
  // distinguish "all saved" from "some failed/canceled" — otherwise
  // we'd close the window and silently lose the unsaved edits.
  let saveResults = []
  try {
    saveResults = await Promise.all(
      unsavedFiles.map((file) =>
        handleResponseForSave(
          e,
          file.id,
          file.filename,
          file.pathname,
          file.markdown,
          file.options,
          file.defaultPath
        )
      )
    )
  } catch (err) {
    log.error('Error while saving before quit:', err)
  }

  const allSaved =
    saveResults.length === unsavedFiles.length &&
    saveResults.every((id) => id != null)
  if (allSaved) {
    ipcMain.emit('window-close-by-id', win.id)
    return
  }

  if (win.isDestroyed()) {
    return
  }
  const { response } = await dialog.showMessageBox(win, {
    type: 'error',
    buttons: [t('dialog.close'), t('dialog.keepOpen')],
    defaultId: 1,
    cancelId: 1,
    message: t('dialog.saveFailure'),
    noLink: true
  })
  if (win.id && response === 0) {
    ipcMain.emit('window-close-by-id', win.id)
  }
})

ipcMain.on('mt::response-file-save', handleResponseForSave)

ipcMain.on('mt::response-export', handleResponseForExport)

// Blog-post pairing (see filesystem/blogPostSync.js). All page I/O is here in
// the main process; the renderer renders and asks.
ipcMain.handle('mt::blog-post-sync', (e, request) => syncPage(request))
ipcMain.handle('mt::blog-post-read-note', (e, mdPath) => readNote(mdPath))
ipcMain.handle('mt::blog-post-pair', (e, request) => pairNote(request))
ipcMain.handle('mt::blog-post-create', (e, request) => createPage(request))
ipcMain.handle('mt::blog-post-create-note', (e, mdPath) => createNote(mdPath))
ipcMain.handle('mt::blog-post-choose', async (e, { kind, defaultPath }) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const filters =
    kind === 'html'
      ? [{ name: 'Hypertext Markup Language', extensions: ['html', 'htm'] }]
      : [{ name: 'Markdown', extensions: MARKDOWN_EXTENSIONS }]
  if (kind === 'new-html') {
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath,
      filters: getExportExtensionFilter('blogPost')
    })
    return canceled ? null : filePath || null
  }
  if (kind === 'new-md') {
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath,
      filters: [{ name: 'Markdown', extensions: MARKDOWN_EXTENSIONS }]
    })
    return canceled ? null : filePath || null
  }
  const { filePaths, canceled } = await dialog.showOpenDialog(win, {
    defaultPath,
    properties: ['openFile'],
    filters
  })
  return canceled || !filePaths.length ? null : filePaths[0]
})

ipcMain.on('mt::response-print', handleResponseForPrint)

ipcMain.on('mt::window::drop', async (e, fileList) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  for (const file of fileList) {
    if (isMarkdownFile(file)) {
      openFileOrFolder(win, file)
      continue
    }

    // Try to import the file
    if (PANDOC_EXTENSIONS.some((ext) => file.endsWith(ext))) {
      const existsPandoc = pandoc.exists()
      if (!existsPandoc) {
        noticePandocNotFound(win)
      } else {
        openPandocFile(win.id, file)
      }
      break
    }
  }
})

ipcMain.on('mt::rename', async (e, { id, pathname, newPathname }) => {
  if (pathname === newPathname) return
  const win = BrowserWindow.fromWebContents(e.sender)

  const doRename = () => {
    fsRename(pathname, newPathname, (err) => {
      if (err) {
        log.error(`mt::rename: Cannot rename "${pathname}" to "${newPathname}".\n${err.stack}`)
        return
      }

      ipcMain.emit('window-change-file-path', win.id, newPathname, pathname)
      e.sender.send('mt::set-pathname', {
        id,
        pathname: newPathname,
        filename: path.basename(newPathname)
      })
    })
  }

  if (!(await exists(newPathname))) {
    doRename()
  } else {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [t('dialog.replace'), t('dialog.cancel')],
      defaultId: 1,
      message: t('dialog.fileExists', { filename: path.basename(newPathname) }),
      cancelId: 1,
      noLink: true
    })

    if (response === 0) {
      doRename()
    }
  }
})

ipcMain.on('mt::response-file-move-to', async (e, { id, pathname }) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    buttonLabel: 'Move to',
    nameFieldLabel: 'Filename:',
    defaultPath: pathname
  })

  if (filePath && !canceled) {
    fsRename(pathname, filePath, (err) => {
      if (err) {
        log.error(`mt::rename: Cannot rename "${pathname}" to "${filePath}".\n${err.stack}`)
        return
      }

      ipcMain.emit('window-change-file-path', win.id, filePath, pathname)
      e.sender.send('mt::set-pathname', {
        id,
        pathname: filePath,
        filename: path.basename(filePath)
      })
    })
  }
})

ipcMain.on('mt::ask-for-open-project-in-sidebar', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    const resolvedPath = normalizeAndResolvePath(filePaths[0])
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath, true)
  }
})

ipcMain.on('mt::format-link-click', (e, { data, dirname }) => {
  if (!data || (!data.href && !data.text)) {
    return
  }

  const urlCandidate = data.href || data.text
  if (URL_REG.test(urlCandidate)) {
    shell.openExternal(urlCandidate)
    return
  } else if (/^[a-z0-9]+:\/\//i.test(urlCandidate)) {
    // Prevent other URLs.
    return
  }

  const href = data.href
  if (!href) {
    return
  }

  let pathname = null
  if (path.isAbsolute(href)) {
    pathname = href
  } else if (dirname && !path.isAbsolute(href)) {
    pathname = path.join(dirname, href)
  }

  if (pathname) {
    pathname = path.normalize(pathname)
    if (isMarkdownFile(pathname)) {
      const win = BrowserWindow.fromWebContents(e.sender)
      openFileOrFolder(win, pathname)
    } else {
      shell.openPath(pathname)
    }
  }
})

// --- commands -------------------------------------

ipcMain.on('mt::cmd-open-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFile(win)
})

ipcMain.on('mt::cmd-new-editor-window', () => {
  newEditorWindow()
})

ipcMain.on('mt::cmd-open-folder', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  openFolder(win)
})

ipcMain.on('mt::cmd-close-window', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  win.close()
})

ipcMain.on('mt::cmd-import-file', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  importFile(win)
})

// --- menu -------------------------------------

export const exportFile = (win, type) => {
  if (win && win.webContents) {
    win.webContents.send('mt::show-export-dialog', type)
  }
}

export const openBlogPost = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::show-blog-post-dialog')
  }
}

export const importFile = async (win) => {
  const existsPandoc = pandoc.exists()

  if (!existsPandoc) {
    return noticePandocNotFound(win)
  }

  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      {
        name: 'All Files',
        extensions: PANDOC_EXTENSIONS
      }
    ]
  })

  if (filePaths && filePaths[0]) {
    openPandocFile(win.id, filePaths[0])
  }
}

export const printDocument = (win) => {
  if (win) {
    win.webContents.send('mt::show-export-dialog', 'print')
  }
}

export const openFile = async (win) => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Markdown document',
        extensions: MARKDOWN_EXTENSIONS
      }
    ]
  })

  if (Array.isArray(filePaths) && filePaths.length > 0) {
    ipcMain.emit('app-open-files-by-id', win.id, filePaths)
  }
}

export const openFolder = async (win) => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory']
  })

  if (filePaths && filePaths[0]) {
    openFileOrFolder(win, filePaths[0])
  }
}

export const openFileOrFolder = (win, pathname) => {
  const resolvedPath = normalizeAndResolvePath(pathname)
  if (isFile(resolvedPath)) {
    ipcMain.emit('app-open-file-by-id', win.id, resolvedPath)
  } else if (isDirectory(resolvedPath)) {
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath)
  } else {
    console.error(`[ERROR] Cannot open unknown file: "${resolvedPath}"`)
  }
}

export const newBlankTab = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::new-untitled-tab')
    showTabBar(win)
  }
}

export const newEditorWindow = () => {
  ipcMain.emit('app-create-editor-window')
}

export const closeTab = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-close-tab')
  }
}

export const closeWindow = (win) => {
  if (win) {
    win.close()
  }
}

export const save = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save')
  }
}

export const saveAs = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-ask-file-save-as')
  }
}

export const exportPDF = (win) => {
  if (win && win.webContents) {
    exportFile(win, 'pdf')
  }
}

export const autoSave = (menuItem, browserWindow) => {
  const { checked } = menuItem
  ipcMain.emit('set-user-preference', { autoSave: checked })
}

export const moveTo = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-move-file')
  }
}

export const rename = (win) => {
  if (win && win.webContents) {
    win.webContents.send('mt::editor-rename-file')
  }
}

export const clearRecentlyUsed = () => {
  ipcMain.emit('menu-clear-recently-used')
}

// --- Commands -------------------------------------------------------------

export const loadFileCommands = (commandManager) => {
  commandManager.add(COMMANDS.FILE_CHECK_UPDATE, checkUpdates)
  commandManager.add(COMMANDS.FILE_CLOSE_TAB, closeTab)
  commandManager.add(COMMANDS.FILE_CLOSE_WINDOW, closeWindow)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE, exportFile)
  commandManager.add(COMMANDS.FILE_IMPORT_FILE, importFile)
  commandManager.add(COMMANDS.FILE_MOVE_FILE, moveTo)
  commandManager.add(COMMANDS.FILE_NEW_FILE, newEditorWindow)
  commandManager.add(COMMANDS.FILE_NEW_TAB, newBlankTab)
  commandManager.add(COMMANDS.FILE_OPEN_FILE, openFile)
  commandManager.add(COMMANDS.FILE_OPEN_FOLDER, openFolder)
  commandManager.add(COMMANDS.FILE_PREFERENCES, userSetting)
  commandManager.add(COMMANDS.FILE_PRINT, printDocument)
  commandManager.add(COMMANDS.FILE_QUIT, app.quit)
  commandManager.add(COMMANDS.FILE_RENAME_FILE, rename)
  commandManager.add(COMMANDS.FILE_SAVE, save)
  commandManager.add(COMMANDS.FILE_SAVE_AS, saveAs)
  commandManager.add(COMMANDS.FILE_EXPORT_FILE_PDF, exportPDF)
}
