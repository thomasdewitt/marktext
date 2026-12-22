import fs from 'fs'
import path from 'path'
import { isFile, isFile2, isSymbolicLink } from './index'
import { minimatch } from 'minimatch'
import { DOCUMENT_EXTENSIONS, MARKDOWN_EXTENSIONS, hasDocumentExtension, hasMarkdownExtension } from './documentKind'

export {
  DOCUMENT_EXTENSIONS,
  LATEX_EXTENSIONS,
  MARKDOWN_EXTENSIONS,
  documentKind,
  hasDocumentExtension,
  hasMarkdownExtension
} from './documentKind'

export const DOCUMENT_INCLUSIONS = Object.freeze(DOCUMENT_EXTENSIONS.map((x) => '*.' + x))

export const IMAGE_EXTENSIONS = Object.freeze(['jpeg', 'jpg', 'png', 'gif', 'svg', 'webp'])

/**
 * Returns true if the path is an image file.
 *
 * @param {string} filepath The path
 */
export const isImageFile = (filepath) => {
  const extname = path.extname(filepath)
  return (
    isFile(filepath) &&
    IMAGE_EXTENSIONS.some((ext) => {
      const EXT_REG = new RegExp(ext, 'i')
      return EXT_REG.test(extname)
    })
  )
}

/**
 * Returns true if the path is a markdown file or symbolic link to a markdown file.
 *
 * @param {string} filepath The path or link path.
 */
export const isMarkdownFile = (filepath) => isFileWith(filepath, hasMarkdownExtension)

/**
 * Returns true if the path is a file the editor opens, or a symbolic link to one.
 *
 * @param {string} filepath The path or link path.
 */
export const isDocumentFile = (filepath) => isFileWith(filepath, hasDocumentExtension)

const isFileWith = (filepath, hasWantedExtension) => {
  if (!isFile2(filepath)) return false

  // Check symbolic link.
  if (isSymbolicLink(filepath)) {
    const targetPath = path.resolve(path.dirname(filepath), fs.readlinkSync(filepath))
    return isFile(targetPath) && hasWantedExtension(targetPath)
  }
  return hasWantedExtension(filepath)
}

/**
 * Check if the both paths point to the same file.
 *
 * @param {string} pathA The first path.
 * @param {string} pathB The second path.
 * @param {boolean} [isNormalized] Are both paths already normalized.
 */
export const isSamePathSync = (pathA, pathB, isNormalized = false) => {
  if (!pathA || !pathB) return false
  // One Unicode form: a name made in Finder has its accents decomposed, the
  // same name typed in a document has them composed, and macOS opens either.
  const a = (isNormalized ? pathA : path.normalize(pathA)).normalize('NFC')
  const b = (isNormalized ? pathB : path.normalize(pathB)).normalize('NFC')
  if (a === b) {
    return true
  } else if (a.toLowerCase() === b.toLowerCase()) {
    try {
      const fiA = fs.statSync(a)
      const fiB = fs.statSync(b)
      return fiA.ino === fiB.ino
    } catch (_) {
      // Ignore error
    }
  }
  return false
}

/**
 * Check whether a file or directory is a child of the given directory.
 *
 * @param {string} dir The parent directory.
 * @param {string} child The file or directory path to check.
 */
export const isChildOfDirectory = (dir, child) => {
  if (!dir || !child) return false
  const relative = path.relative(dir, child)
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Returns true if the pathname matches one of the exclude patterns.
 *
 * @param {string} pathname Path of file or directory
 * @param {string} patterns Glob expressions
 */
export const checkPathExcludePattern = (pathname, patterns) => {
  if (!pathname || typeof pathname !== 'string') return false
  for (const pattern of patterns) {
    if (minimatch(pathname, pattern, { matchBase: true })) {
      return true
    }
  }
  return false
}
