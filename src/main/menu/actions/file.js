import { linkTarget } from '../../filesystem/linkTarget'
import { readFile } from 'fs/promises'
import path from 'path'
import { BrowserWindow, app, dialog, shell, ipcMain } from 'electron'
import log from 'electron-log'
import { isDirectory, isFile } from 'common/filesystem'
import { DOCUMENT_EXTENSIONS, LATEX_EXTENSIONS, MARKDOWN_EXTENSIONS, isDocumentFile } from 'common/filesystem/paths'
import { findTemplate, templatePath } from 'common/templates'
import { checkUpdates, userSetting } from './marktext'
import { showTabBar } from './view'
import { COMMANDS } from '../../commands'
import { EXTENSION_HASN } from '../../config'
import { normalizeAndResolvePath, writeFile } from '../../filesystem'
import '../../filesystem/saveDocuments'
import { getPath } from '../../utils'
import { safeSend } from '../../utils/safeSend'
import { t } from '../../i18n'
import { applyPostAssets, findSiblingPostAssets } from '../../filesystem/blogPostAssets'
import { createNote, createPage, pairNote, readNote, syncPage } from '../../filesystem/blogPostSync'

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

const removePrintServiceFromWindow = (win) => {
  // remove print service content and restore GUI
  win.webContents.send('mt::print-service-clearup')
}

// --- events -----------------------------------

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
    if (isDocumentFile(file)) {
      openFileOrFolder(win, file)
    }
  }
})

// Where the open dialogs start: the folder last chosen in one of them. Since
// Electron 43 a dialog without a defaultPath starts in Downloads every time,
// instead of where the system last left it.
let lastOpenedFrom
const startFolder = () => (lastOpenedFrom ? { defaultPath: lastOpenedFrom } : {})
const rememberFolder = (filePaths) => {
  if (filePaths && filePaths[0]) lastOpenedFrom = path.dirname(filePaths[0])
}

ipcMain.on('mt::ask-for-open-project-in-sidebar', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const { filePaths } = await dialog.showOpenDialog(win, {
    ...startFolder(),
    properties: ['openDirectory', 'createDirectory']
  })
  rememberFolder(filePaths)

  if (filePaths && filePaths[0]) {
    const resolvedPath = normalizeAndResolvePath(filePaths[0])
    ipcMain.emit('app-open-directory-by-id', win.id, resolvedPath, true)
  }
})

const MARKDOWN_FILTER = { name: 'Markdown', extensions: ['md'] }
const LATEX_FILTER = { name: 'LaTeX', extensions: ['tex'] }

// The tab bar's "+": a new Markdown or LaTeX document wherever the writer
// chooses, made empty and opened. `dirname` is where the dialog starts. With a
// template (`templateId`, see common/templates.js) the dialog offers only the
// template's format, the file is given the template's extension whatever was
// typed, and it starts as the template. A file that is already there is opened
// as it is, never emptied or overwritten.
ipcMain.on('mt::new-document-dialog', async (e, dirname, templateId) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const template = templateId ? findTemplate(templateId) : null
  if (templateId && !template) {
    log.error(`mt::new-document-dialog: no template "${templateId}".`)
    return
  }
  const start = dirname && isDirectory(dirname) ? dirname : app.getPath('documents')
  const { filePath: chosen, canceled } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(start, template ? template.filename : 'Untitled.md'),
    filters: template ? [LATEX_FILTER] : [MARKDOWN_FILTER, LATEX_FILTER],
    properties: ['createDirectory', 'showOverwriteConfirmation']
  })
  if (canceled || !chosen) return
  const filePath = template ? templatePath(chosen, template) : chosen
  if (!isFile(filePath)) {
    try {
      const content = template
        ? await readFile(path.join(global.__static, 'templates', template.file), 'utf8')
        : ''
      await writeFile(filePath, content)
    } catch (error) {
      log.error(`mt::new-document-dialog: cannot create "${filePath}".`, error)
      dialog.showErrorBox(t('dialog.newDocumentFailed'), `${filePath}\n\n${error.message}`)
      return
    }
  }
  openFileOrFolder(win, filePath)
})

// File > New from Template: the renderer knows the folder the dialog should
// start in, so it is asked to open the dialog.
export const newDocumentFromTemplate = (win, templateId) => {
  safeSend(win, 'mt::ask-new-document', templateId)
}

// A link followed in the editor. `data.href` is the target as written in the document.
ipcMain.on('mt::format-link-click', (e, { data, dirname }) => {
  const target = linkTarget(data && data.href, dirname)
  if (!target) return
  if (target.external) {
    shell.openExternal(target.external)
  } else if (isDocumentFile(target.pathname)) {
    openFileOrFolder(BrowserWindow.fromWebContents(e.sender), target.pathname)
  } else {
    shell.openPath(target.pathname)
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

export const printDocument = (win) => {
  if (win) {
    win.webContents.send('mt::show-export-dialog', 'print')
  }
}

export const openFile = async (win) => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    ...startFolder(),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Documents', extensions: DOCUMENT_EXTENSIONS },
      { name: 'Markdown', extensions: MARKDOWN_EXTENSIONS },
      { name: 'LaTeX', extensions: LATEX_EXTENSIONS }
    ]
  })
  rememberFolder(filePaths)

  if (Array.isArray(filePaths) && filePaths.length > 0) {
    ipcMain.emit('app-open-files-by-id', win.id, filePaths)
  }
}

export const openFolder = async (win) => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    ...startFolder(),
    properties: ['openDirectory', 'createDirectory']
  })
  rememberFolder(filePaths)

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
