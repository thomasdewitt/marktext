import dayjs from 'dayjs'
import { getUniqueId, deepClone } from '../util'
import { i18n } from '../i18n'

/**
 * Default internel markdown document with editor options.
 *
 * @type {IDocumentState} Internel markdown document
 */
export const defaultFileState = {
  // Whether the document is on disk as it is here.
  isSaved: true,
  // Goes up with every change to what a save would write, so that the news of
  // a finished save can tell whether it wrote the latest (documents/saving.js).
  revision: 0,
  // The last report of a change of its file the tab has heard (main's knownContent.js).
  diskReport: 0,
  // Full path to the file or empty. If the value is empty the file doesn't exist on disk.
  pathname: '',
  // The blog page this note is paired with: null, or { htmlPath, held, revision }
  // (see documents/blogPost.js).
  blogPost: null,
  // For a LaTeX file, how its last build went:
  //   { building, pdf, revision, ok, errors, warnings, failure }
  // `pdf` is the PDF to show (in the build folder), `revision` counts the
  // builds that changed it, `failure` is set when no build could run.
  // null until the first build starts (see documents/latex.js).
  latex: null,
  filename: 'Untitled-1',
  markdown: '',
  encoding: {
    encoding: 'utf8',
    isBom: false
  },
  lineEnding: 'lf', // lf or crlf
  adjustLineEndingOnSave: false, // convert editor buffer (LF) to CRLF when saving
  wordCount: {
    paragraph: 0,
    word: 0,
    character: 0,
    all: 0,
    // The same counts for the selected text, or null with nothing selected.
    selection: null
  },
  searchMatches: {
    index: -1,
    matches: [],
    value: ''
  },
  // Per tab notifications
  notifications: [],
  // The headings the editor reported for this document, or null until the
  // editor has shown it once.
  tocList: null
}

// Today's note name, M-D-YY, or "M-D-YY 2", "M-D-YY 3", ... when that is taken. `taken`
// holds names without their extension.
export const nextDatedName = (taken, today = dayjs().format('M-D-YY')) => {
  let candidate = today
  for (let counter = 2; taken.has(candidate); counter += 1) {
    candidate = `${today} ${counter}`
  }
  return candidate
}

const buildDateFilename = (tabs) =>
  nextDatedName(new Set(tabs.filter((tab) => tab && tab.pathname === '' && tab.filename).map((tab) => tab.filename)))

export const getBlankFileState = (
  tabs,
  defaultEncoding = 'utf8',
  lineEnding = 'lf',
  markdown = ''
) => {
  const fileState = deepClone(defaultFileState)
  const id = getUniqueId()

  // We may pass markdown=null as parameter.
  if (markdown == null) {
    markdown = ''
  }

  fileState.encoding.encoding = defaultEncoding
  return Object.assign(fileState, {
    lineEnding,
    adjustLineEndingOnSave: lineEnding.toLowerCase() === 'crlf',
    id,
    filename: buildDateFilename(tabs),
    markdown
  })
}

/**
 * Creates a internal document from the given document.
 *
 * @param {IMarkdownDocument} markdownDocument Markdown document
 * @param {String} [id] Random identifier
 * @returns {IDocumentState} Returns a document state
 */
export const createDocumentState = (markdownDocument, id = getUniqueId()) => {
  const docState = deepClone(defaultFileState)
  const {
    markdown,
    filename,
    pathname,
    encoding,
    lineEnding,
    adjustLineEndingOnSave
  } = markdownDocument

  assertLineEnding(adjustLineEndingOnSave, lineEnding)

  return Object.assign(docState, {
    id,
    markdown,
    filename,
    pathname,
    encoding,
    lineEnding,
    adjustLineEndingOnSave,
    tocList: Array.isArray(markdownDocument.tocList) ? markdownDocument.tocList : null
  })
}

const assertLineEnding = (adjustLineEndingOnSave, lineEnding) => {
  lineEnding = lineEnding.toLowerCase()
  if (
    (adjustLineEndingOnSave && lineEnding !== 'crlf') ||
    (!adjustLineEndingOnSave && lineEnding === 'crlf')
  ) {
    console.error(i18n.global.t('store.help.lineEndingAssertionError'))
  }
}
