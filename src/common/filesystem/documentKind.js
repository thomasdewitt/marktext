// Which files the editor opens, and as what. Imported by the main process,
// the preload script and the renderer, so it must not import anything.

export const MARKDOWN_EXTENSIONS = Object.freeze([
  'markdown',
  'mdown',
  'mkdn',
  'md',
  'mkd',
  'mdwn',
  'mdtxt',
  'mdtext',
  'mdx',
  'text',
  'txt'
])

export const LATEX_EXTENSIONS = Object.freeze(['tex'])

// The plain-text files that live beside a LaTeX document.
export const PLAIN_TEXT_EXTENSIONS = Object.freeze(['bib', 'sty', 'cls', 'bst'])

/** Every extension the editor opens. */
export const DOCUMENT_EXTENSIONS = Object.freeze([
  ...MARKDOWN_EXTENSIONS,
  ...LATEX_EXTENSIONS,
  ...PLAIN_TEXT_EXTENSIONS
])

const hasExtension = (filename, extensions) => {
  if (!filename || typeof filename !== 'string') return false
  const lower = filename.toLowerCase()
  return extensions.some((ext) => lower.endsWith(`.${ext}`))
}

/**
 * Returns true if the filename matches one of the markdown extensions.
 *
 * @param {string} filename Path or filename
 */
export const hasMarkdownExtension = (filename) => hasExtension(filename, MARKDOWN_EXTENSIONS)

/**
 * What kind of document a file is, by its name: 'markdown', 'latex', 'text'
 * (edited as plain source), or null for a file the editor does not open.
 *
 * @param {string} filename Path or filename
 * @returns {'markdown'|'latex'|'text'|null}
 */
export const documentKind = (filename) => {
  if (hasExtension(filename, LATEX_EXTENSIONS)) return 'latex'
  if (hasExtension(filename, PLAIN_TEXT_EXTENSIONS)) return 'text'
  if (hasMarkdownExtension(filename)) return 'markdown'
  return null
}

/** Returns true if the filename is one the editor opens. */
export const hasDocumentExtension = (filename) => documentKind(filename) !== null

/**
 * The kind of an open tab. A tab with no file yet, or a file of an unknown
 * type opened by hand, is edited as Markdown.
 *
 * @param {{pathname?: string}} file
 */
export const kindOfTab = (file) => (file && documentKind(file.pathname)) || 'markdown'
