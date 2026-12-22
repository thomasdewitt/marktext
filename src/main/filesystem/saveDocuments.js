// Saving, renaming and moving the documents of a window, and the questions
// asked about unsaved ones before a tab or the window closes.
//
// The renderer owns the documents. A request carries a document as
//
//   { id, revision, filename, pathname, markdown, options, defaultPath,
//     automatic, diskReport }
//
// `pathname` is empty for one that has no file yet; `options` is its encoding
// and line endings; `defaultPath` is the folder a new file goes to. `revision`
// numbers the state of the text the request was made from, and comes back in
// `mt::tab-saved`, so that the renderer can tell a tab whose text is on disk
// from one that was edited while the file was being written. `automatic` is
// true for an auto save, and comes back too. `diskReport` is the last report of
// a change on disk the tab has heard (knownContent.js). The news of a
// file's new place, `mt::set-pathname`, says nothing about its text.

import path from 'path'
import { rename as fsRename } from 'fs-extra'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import log from 'electron-log'
import { exists } from 'common/filesystem'
import { readBlogHtml } from 'common/blogPostFrontMatter'
import { inTurn } from './inTurn'
import { isChangedOutside, isReportedSince, noteContent } from './knownContent'
import { encodeDocument, writeMarkdownFile } from './markdown'
import { getPath, getRecommendTitleFromMarkdownString } from '../utils'
import { safeSend } from '../utils/safeSend'
import { t } from '../i18n'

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

/** The name proposed for a document without a file: its first heading, else its tab's name. */
const recommendedFilename = ({ markdown, filename }) =>
  `${sanitizeRecommendFilename(getRecommendTitleFromMarkdownString(markdown) || filename)}.md`

/** The path chosen in a save dialog, with `.md` when no extension was typed; null if cancelled. */
const askForPath = async (win, defaultPath) => {
  const { filePath, canceled } = await dialog.showSaveDialog(win, { defaultPath })
  if (!filePath || canceled) return null
  const chosen = path.resolve(filePath)
  // The tab, the watcher and the recent files must all name the file that is
  // written, which gets `.md` when the chosen name has no extension.
  return path.extname(chosen) ? chosen : `${chosen}.md`
}

/**
 * Where a document without a file is saved: into its folder without asking,
 * but only when no file there has its name; otherwise wherever the writer
 * says.
 */
const placeForNewDocument = async (win, file) => {
  const { defaultPath } = file
  const name = recommendedFilename(file)
  if (defaultPath && (await exists(defaultPath))) {
    const candidate = path.join(defaultPath, name)
    if (!(await exists(candidate))) return candidate
  }
  return askForPath(win, path.join(defaultPath || getPath('documents'), name))
}

/**
 * Write a document to `filePath` and tell the window, the watcher and the
 * recent files. Resolves to the document's id, or to undefined when writing
 * failed (which the renderer is told).
 */
const writeDocument = async (win, file, filePath) => {
  const { id, revision, pathname, markdown, options, automatic, diskReport = 0 } = file
  try {
    // News of another program's change is on its way to the tab, which merges
    // or asks when it arrives, and saves then.
    if (pathname === filePath && isReportedSince(win.id, filePath, diskReport)) return undefined
    // Another program wrote the file, and the writer has not heard yet: they
    // are told instead. The renderer merges the two and saves again, or asks
    // (the tab's notice), and then the next save goes ahead.
    if (pathname === filePath && (await isChangedOutside(win.id, filePath))) {
      ipcMain.emit('watcher-report-file', win, filePath, true)
      return undefined
    }
    await writeMarkdownFile(filePath, markdown, options)
    noteContent(win.id, filePath, encodeDocument(markdown, options))
  } catch (err) {
    log.error('Error while saving:', err)
    safeSend(win, 'mt::tab-save-failure', id, err.message)
    return undefined
  }

  // A note paired with a blog page (`blog_html` in its front matter): the
  // renderer renders the body from exactly this text and asks for the page to
  // be updated (mt::blog-post-sync). Working from the written text rather than
  // the editor's state means it also works in source-code mode and for every
  // save route. The text goes along only when it names a page; null tells the
  // renderer the note is not (or no longer) paired.
  safeSend(win, 'mt::blog-post-note-saved', {
    id,
    pathname: filePath,
    markdown: readBlogHtml(markdown) ? markdown : null,
    automatic
  })

  if (!pathname) {
    ipcMain.emit('window-add-file-path', win.id, filePath)
    ipcMain.emit('menu-add-recently-used', filePath)
  } else if (pathname !== filePath) {
    ipcMain.emit('window-change-file-path', win.id, filePath, pathname)
  }

  if (pathname !== filePath) {
    safeSend(win, 'mt::set-pathname', { id, pathname: filePath, filename: path.basename(filePath) })
  }
  safeSend(win, 'mt::tab-saved', { id, revision, automatic })
  return id
}

/**
 * Save a document to its file, or a new one to a file of its own. Resolves to
 * the document's id, or to undefined when it was not saved.
 */
export const saveDocument = async (win, file) => {
  const filePath = file.pathname ? path.resolve(file.pathname) : await placeForNewDocument(win, file)
  return filePath ? writeDocument(win, file, filePath) : undefined
}

export const saveDocumentAs = async (win, file) => {
  const proposed = file.pathname || path.join(file.defaultPath || getPath('documents'), recommendedFilename(file))
  const filePath = await askForPath(win, proposed)
  return filePath ? writeDocument(win, file, filePath) : undefined
}

/** Resolves to 'save', 'discard', or null when the writer cancelled. */
const askAboutUnsaved = async (win, files) => {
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
  return ['save', 'discard'][response] || null
}

/**
 * Save documents one after another; resolves to the ids of those saved. Not
 * side by side: two new documents with the same first heading would both find
 * its file name free, and there is one save dialog at a time.
 */
const saveDocuments = async (win, files) => {
  const ids = []
  for (const file of files) {
    const id = await saveDocument(win, file)
    if (id != null) ids.push(id)
  }
  return ids
}

const saveAndCloseTabs = async (win, files) => {
  const answer = await askAboutUnsaved(win, files)
  if (!answer) return
  const ids = answer === 'save' ? await saveDocuments(win, files) : files.map((file) => file.id)
  safeSend(win, 'mt::force-close-tabs-by-id', ids)
}

const confirmCloseWindow = async (win, files) => {
  const answer = await askAboutUnsaved(win, files)
  if (!answer) return
  if (answer === 'save') {
    // Closing now would lose the edits of a document that was not saved: a
    // write that failed, or a save dialog that was cancelled.
    const saved = await saveDocuments(win, files)
    if (saved.length < files.length) {
      if (win.isDestroyed()) return
      const { response } = await dialog.showMessageBox(win, {
        type: 'error',
        buttons: [t('dialog.close'), t('dialog.keepOpen')],
        defaultId: 1,
        cancelId: 1,
        message: t('dialog.saveFailure'),
        noLink: true
      })
      if (response !== 0) return
    }
  }
  ipcMain.emit('window-close-by-id', win.id)
}

/** Move a document's file, after any save of it still being written. */
const moveDocument = async (win, { id, pathname, newPathname }) => {
  try {
    await inTurn(pathname, () => fsRename(pathname, newPathname))
  } catch (err) {
    log.error(`Cannot rename "${pathname}" to "${newPathname}".`, err)
    safeSend(win, 'mt::show-notification', {
      title: t('sideBar.project.errorWhileMovingFile'),
      type: 'error',
      message: err.message
    })
    return
  }
  ipcMain.emit('window-change-file-path', win.id, newPathname, pathname)
  safeSend(win, 'mt::set-pathname', { id, pathname: newPathname, filename: path.basename(newPathname) })
}

const renameDocument = async (win, request) => {
  const { pathname, newPathname } = request
  if (pathname === newPathname) return
  if (await exists(newPathname)) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [t('dialog.replace'), t('dialog.cancel')],
      defaultId: 1,
      message: t('dialog.fileExists', { filename: path.basename(newPathname) }),
      cancelId: 1,
      noLink: true
    })
    if (response !== 0) return
  }
  await moveDocument(win, request)
}

const askWhereToMove = async (win, { id, pathname }) => {
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    buttonLabel: 'Move to',
    nameFieldLabel: 'Filename:',
    defaultPath: pathname
  })
  if (filePath && !canceled) await moveDocument(win, { id, pathname, newPathname: filePath })
}

const on = (channel, handler) =>
  ipcMain.on(channel, async (e, request) => {
    try {
      await handler(BrowserWindow.fromWebContents(e.sender), request)
    } catch (err) {
      log.error(`${channel}:`, err)
    }
  })

on('mt::response-file-save', saveDocument)
on('mt::response-file-save-as', saveDocumentAs)
on('mt::save-and-close-tabs', saveAndCloseTabs)
on('mt::close-window-confirm', confirmCloseWindow)
on('mt::rename', renameDocument)
on('mt::response-file-move-to', askWhereToMove)
