// Exporting a Markdown document (File > Export, File > Print): a styled HTML
// page, a blog post page, a PDF or a printout, made from the document's text
// and the preferences. No editor is needed. The HTML comes from Muya's
// exporter (the marked fork, KaTeX, Prism) as before, so a page comes out the
// same for the same text.
//
// `renderExport` makes the HTML. `exportDocument` does what the editor did on
// the 'export' event: hands a page to the main process to save, or lays the
// printout into the window for Electron to print or turn into a PDF, and
// tells the user when that fails. `clearPrintout` takes the printout away
// again (the 'print-service-clearup' event).

import log from 'electron-log'
import ExportHtml, { getSanitizeHtml } from 'muya/lib/utils/exportHtml'
import notice from '@/services/notification'
import Printer from '@/services/printService'
import { getCssForOptions, getHtmlToc } from '@/util/pdf'
import { useEditorStore } from '@/store/editor'
import { t } from '@/i18n'
import { outline } from './languages/markdown/outline'

const TYPES = ['styledHtml', 'blogPost', 'pdf', 'print']

/** The markdown options of the export: the preferences of the same names. */
const markdownOptions = (preferences) => ({
  superSubScript: preferences.superSubScript,
  footnote: preferences.footnote,
  isGitlabCompatibilityEnabled: preferences.isGitlabCompatibilityEnabled
})

/**
 * The headings for the table of contents, as util/pdf's getHtmlToc reads
 * them: [{ content, lvl }], the top-level headings in order.
 *
 * @param {string} markdown
 */
export const tocOf = (markdown) => outline(markdown).map(({ level, title }) => ({ content: title, lvl: level }))

/**
 * The exported HTML.
 *
 * @param {object} args
 * @param {string} args.markdown The document.
 * @param {object} args.options What the 'export' event carries: `type`
 *   ('styledHtml', 'blogPost', 'pdf' or 'print') and the page options of the
 *   export dialog.
 * @param {object} args.preferences The preferences store's state.
 * @returns {Promise<string>} The page (styledHtml, blogPost), or the HTML to
 *   print (pdf, print).
 */
export const renderExport = async ({ markdown, options, preferences }) => {
  const { type, header, footer, headerFooterStyled, htmlTitle } = options
  if (!TYPES.includes(type)) throw new Error(`Invalid type to export: "${type}".`)
  const exporter = new ExportHtml(markdown, markdownOptions(preferences))
  if (type === 'blogPost') return exporter.generateBlogPost()

  const extraCss = getCssForOptions(options)
  const toc = getHtmlToc(tocOf(markdown), options)
  if (type === 'styledHtml') {
    return exporter.generate({ title: htmlTitle || '', printOptimization: false, extraCss, toc })
  }
  return exporter.generate({ title: '', printOptimization: true, extraCss, toc, header, footer, headerFooterStyled })
}

// The printout lives in the window from when it is laid out until the main
// process has printed it.
const printer = new Printer()

/** Takes the printout out of the window. */
export const clearPrintout = () => printer.clearup()

// What to log and tell the user when an export fails.
const FAILURES = {
  styledHtml: (htmlTitle, err) => ({
    log: 'Failed to export document:',
    title: t('editor.export.failed', { type: htmlTitle || 'html' }),
    message: err.message || t('editor.export.error')
  }),
  blogPost: (htmlTitle, err) => ({
    log: 'Failed to export blog post:',
    title: t('editor.export.failed', { type: 'blog post' }),
    message: err.message || t('editor.export.error')
  }),
  pdf: (htmlTitle) => ({
    log: 'Failed to export document:',
    title: t('editor.export.failed', { type: 'PDF' }),
    message: t('editor.export.errorExporting', { type: htmlTitle || 'PDF' })
  }),
  print: (htmlTitle) => ({
    log: 'Failed to export document:',
    title: t('editor.print.failed'),
    message: t('editor.print.error', { title: htmlTitle || '' })
  })
}

/**
 * Export the document as the 'export' event asks.
 *
 * @param {object} args As for `renderExport`.
 */
export const exportDocument = async ({ markdown, options, preferences }) => {
  const { type, htmlTitle } = options
  if (!TYPES.includes(type)) throw new Error(`Invalid type to export: "${type}".`)
  const editorStore = useEditorStore()
  try {
    const html = await renderExport({ markdown, options, preferences })
    if (type === 'styledHtml' || type === 'blogPost') {
      editorStore.EXPORT({ type, content: html })
      return
    }
    printer.renderMarkdown(html, true)
    if (type === 'pdf') {
      // Electron sets the page size.
      const { pageSize, pageSizeWidth, pageSizeHeight, isLandscape } = options
      editorStore.EXPORT({ type, pageOptions: { pageSize, pageSizeWidth, pageSizeHeight, isLandscape } })
    } else {
      editorStore.PRINT_RESPONSE()
    }
  } catch (err) {
    const failure = FAILURES[type](htmlTitle, err)
    log.error(failure.log, err)
    notice.notify({ title: failure.title, type: 'error', message: failure.message })
    if (type === 'pdf' || type === 'print') clearPrintout()
  }
}

/**
 * Edit > Copy as HTML: the HTML of a piece of markdown (the selection), put
 * on the clipboard as text, as Muya did.
 *
 * @param {string} text
 * @param {object} preferences The preferences store's state.
 * @returns {string|null} The HTML copied, or null for no text.
 */
export const copyAsHtml = (text, preferences) => {
  if (text.length === 0) return null
  const html = getSanitizeHtml(text, markdownOptions(preferences))
  window.electron.clipboard.writeText(html)
  return html
}
