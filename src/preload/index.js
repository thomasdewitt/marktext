import { contextBridge, ipcRenderer, shell, webUtils } from 'electron'
import fs from 'fs-extra'
import { isFile, isDirectory, ensureDirSync } from 'common/filesystem'
import { electronAPI } from '@electron-toolkit/preload'
import {
  isChildOfDirectory,
  hasDocumentExtension,
  hasMarkdownExtension,
  DOCUMENT_INCLUSIONS,
  isSamePathSync,
  isImageFile
} from 'common/filesystem/paths'
import path from 'path'
import { loadTranslations } from '../common/i18n'

const grepPath = process.env.MARKTEXT_GREP_PATH || 'grep'

const i18nUtils = {
  loadTranslations
}

const customElectronAPI = {
  shell,
  // Kept by the main process (src/main/clipboard.js); both return promises.
  clipboard: {
    writeText: (text) => ipcRenderer.invoke('mt::clipboard-write-text', text),
    readText: () => ipcRenderer.invoke('mt::clipboard-read-text')
  },
  webUtils
}

const fileUtilsAPI = {
  isFile: (path) => isFile(path),
  isDirectory: (path) => isDirectory(path),
  emptyDir: (path) => fs.emptyDir(path),
  copy: (src, dest) => fs.copy(src, dest),
  ensureDir: (path) => fs.ensureDir(path),
  outputFile: (path, data) => fs.outputFile(path, data),
  move: (src, dest) => fs.move(src, dest),
  stat: (path) => fs.stat(path),
  writeFile: (path, data) => fs.writeFile(path, data),
  readFile: (path) => fs.readFile(path),
  readdir: (path) => fs.readdir(path),
  ensureDirSync: (path) => ensureDirSync(path),
  pathExistsSync: (path) => fs.pathExistsSync(path),
  isChildOfDirectory: (dir, child) => isChildOfDirectory(dir, child),
  hasDocumentExtension: (filename) => hasDocumentExtension(filename),
  hasMarkdownExtension: (filename) => hasMarkdownExtension(filename),
  DOCUMENT_INCLUSIONS,
  isSamePathSync: (pathA, pathB) => isSamePathSync(pathA, pathB),
  isImageFile: (filepath) => isImageFile(filepath)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', {
      ...electronAPI,
      ...customElectronAPI
    })
    contextBridge.exposeInMainWorld('grepPath', grepPath)
    contextBridge.exposeInMainWorld('fileUtils', fileUtilsAPI)
    contextBridge.exposeInMainWorld('path', path)
    contextBridge.exposeInMainWorld('i18nUtils', i18nUtils)
  } catch (error) {
    console.error(error)
  }
} else {
  window.electron = { ...electronAPI, ...customElectronAPI }
  window.grepPath = grepPath
  window.fileUtils = fileUtilsAPI
  window.path = path
  window.i18nUtils = i18nUtils
}
