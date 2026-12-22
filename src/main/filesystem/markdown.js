import fsPromises from 'fs/promises'
import path from 'path'
import log from 'electron-log'
import iconv from 'iconv-lite'
import { LINE_ENDING_REG, LF_LINE_ENDING_REG, CRLF_LINE_ENDING_REG } from '../config'
import { isDirectory2 } from 'common/filesystem'
import { isDocumentFile } from 'common/filesystem/paths'
import { normalizeAndResolvePath, atomicWriteFile } from '../filesystem'
import { guessEncoding } from './encoding'

const getLineEnding = (lineEnding) => {
  if (lineEnding === 'lf') {
    return '\n'
  } else if (lineEnding === 'crlf') {
    return '\r\n'
  }

  // This should not happend but use fallback value.
  log.error(`Invalid end of line character: expected "lf" or "crlf" but got "${lineEnding}".`)
  return '\n'
}

const convertLineEndings = (text, lineEnding) => {
  return text.replace(LINE_ENDING_REG, getLineEnding(lineEnding))
}

/**
 * Special function to normalize the paths of directories and of the files the
 * editor opens (Markdown, LaTeX).
 *
 * @param {string} pathname The path to the file or directory.
 * @returns {{isDir: boolean, path: string}?} Returns the normalize path and a
 * directory hint or null if it's not a directory or a file the editor opens.
 */
export const normalizeMarkdownPath = (pathname) => {
  const isDir = isDirectory2(pathname)
  if (isDir || isDocumentFile(pathname)) {
    // Normalize and resolve the path or link target.
    const resolved = normalizeAndResolvePath(pathname)
    if (resolved) {
      return { isDir, path: resolved }
    } else {
      console.error(`[ERROR] Cannot resolve "${pathname}".`)
    }
  }
  return null
}

/**
 * Write the content into a file, at exactly the path given: whoever picks a
 * new file's name gives it its extension (see saveDocuments.js).
 *
 * @param {string} pathname The path to the file.
 * @param {string} content The buffer to save.
 * @param {IMarkdownDocumentOptions} options The markdown document options
 */
export const writeMarkdownFile = (pathname, content, options) =>
  // Atomic write-to-temp + rename; survives a crash or power loss without
  // truncating the prior on-disk content.
  atomicWriteFile(pathname, encodeDocument(content, options))

/**
 * The bytes a save writes for a buffer: its line endings and encoding as the
 * document's options say.
 *
 * @param {string} content The buffer.
 * @param {IMarkdownDocumentOptions} options The document's options.
 * @returns {Buffer}
 */
export const encodeDocument = (content, options) => {
  const { adjustLineEndingOnSave, lineEnding } = options
  const { encoding, isBom } = options.encoding
  if (adjustLineEndingOnSave) {
    content = convertLineEndings(content, lineEnding)
  }
  return iconv.encode(content, encoding, { addBOM: isBom })
}

/**
 * Reads the contents of a markdown file.
 *
 * @param {string} pathname The path to the markdown file.
 * @param {string} preferredEol The preferred EOL.
 * @returns {IMarkdownDocumentRaw} Returns a raw markdown document.
 */
export const loadMarkdownFile = async (pathname, preferredEol) =>
  decodeDocument(await fsPromises.readFile(path.resolve(pathname)), pathname, preferredEol)

/** The document held by a file's bytes, as `loadMarkdownFile` returns it. */
export const decodeDocument = (buffer, pathname, preferredEol) => {
  // TODO: Use streams to not buffer the file multiple times and only guess
  //       encoding on the first 256/512 bytes.

  const encoding = guessEncoding(buffer)
  const supported = iconv.encodingExists(encoding.encoding)
  if (!supported) {
    throw new Error(`"${encoding.encoding}" encoding is not supported.`)
  }

  let markdown = iconv.decode(buffer, encoding.encoding)

  // Detect line ending
  const isLf = LF_LINE_ENDING_REG.test(markdown)
  const isCrlf = CRLF_LINE_ENDING_REG.test(markdown)
  const isMixedLineEndings = isLf && isCrlf
  const isUnknownEnding = !isLf && !isCrlf
  let lineEnding = preferredEol
  if (isLf && !isCrlf) {
    lineEnding = 'lf'
  } else if (isCrlf && !isLf) {
    lineEnding = 'crlf'
  }

  let adjustLineEndingOnSave = false
  if (isMixedLineEndings || isUnknownEnding || lineEnding !== 'lf') {
    adjustLineEndingOnSave = lineEnding !== 'lf'
    // Convert to LF for internal use.
    markdown = convertLineEndings(markdown, 'lf')
  }

  const filename = path.basename(pathname)
  return {
    // document information
    markdown,
    filename,
    pathname,

    // options
    encoding,
    lineEnding,
    adjustLineEndingOnSave,

    // raw file information
    isMixedLineEndings
  }
}
