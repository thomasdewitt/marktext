// Exporting without an editor: what goes to the exporter, and what is done
// with the page. Muya's exporter needs a DOM to render (DOMPurify, the
// serialization through a <div>), which these tests do not have, so it is
// replaced by one that records its calls; the e2e specs export for real.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ exporter: [], store: [], notices: [], printer: [], logs: [] }))
const failWith = vi.hoisted(() => ({ error: null }))

vi.mock('muya/lib/utils/exportHtml', () => ({
  default: class {
    constructor(markdown, options) {
      calls.exporter.push({ markdown, options })
    }

    async generate(options) {
      if (failWith.error) throw failWith.error
      calls.exporter.push({ generate: options })
      return '<html>styled</html>'
    }

    async generateBlogPost() {
      if (failWith.error) throw failWith.error
      return '<html>post</html>'
    }
  },
  getSanitizeHtml: (text, options) => `<p>${text}</p> ${JSON.stringify(options)}`
}))
vi.mock('@/util/pdf', () => ({
  getCssForOptions: (options) => `css for ${options.type}`,
  getHtmlToc: (toc) => JSON.stringify(toc)
}))
vi.mock('@/services/printService', () => ({
  default: class {
    renderMarkdown(html, renderStatic) {
      calls.printer.push(['render', html, renderStatic])
    }

    clearup() {
      calls.printer.push(['clear'])
    }
  }
}))
vi.mock('@/store/editor', () => ({
  useEditorStore: () => ({
    EXPORT: (payload) => calls.store.push(['EXPORT', payload]),
    PRINT_RESPONSE: () => calls.store.push(['PRINT_RESPONSE'])
  })
}))
vi.mock('@/services/notification', () => ({ default: { notify: (notice) => calls.notices.push(notice) } }))
vi.mock('electron-log', () => ({ default: { error: (...args) => calls.logs.push(args) } }))
vi.mock('@/i18n', () => ({ t: (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key) }))

const { clearPrintout, copyAsHtml, exportDocument, renderExport, tocOf } = await import('@/editor/exportDocument')

const PREFERENCES = { superSubScript: true, footnote: true, isGitlabCompatibilityEnabled: false, fontSize: 16 }
const MARKDOWN = '---\ntitle: T\n---\n# One\n\n## Two ##\n\n> # quoted\n\nThree\n=====\n'

beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0
  failWith.error = null
})

describe('Export: the table of contents', () => {
  it('lists the top-level headings with their levels, as getHtmlToc reads them', () => {
    expect(tocOf(MARKDOWN)).toEqual([
      { content: 'One', lvl: 1 },
      { content: 'Two', lvl: 2 },
      { content: 'Three', lvl: 1 }
    ])
  })
})

describe('Export: the HTML', () => {
  it('gives the exporter the markdown options from the preferences, and nothing else', async () => {
    await renderExport({ markdown: MARKDOWN, options: { type: 'blogPost' }, preferences: PREFERENCES })
    expect(calls.exporter[0]).toEqual({
      markdown: MARKDOWN,
      options: { superSubScript: true, footnote: true, isGitlabCompatibilityEnabled: false }
    })
  })

  it('makes a styled page with the title, the extra CSS and the table of contents', async () => {
    const options = { type: 'styledHtml', htmlTitle: 'Notes' }
    expect(await renderExport({ markdown: MARKDOWN, options, preferences: PREFERENCES })).toBe('<html>styled</html>')
    expect(calls.exporter[1].generate).toEqual({
      title: 'Notes',
      printOptimization: false,
      extraCss: 'css for styledHtml',
      toc: JSON.stringify(tocOf(MARKDOWN))
    })
  })

  it('makes the printout with the header and footer, optimized for print', async () => {
    const options = { type: 'pdf', htmlTitle: 'Notes', header: { type: 1 }, footer: { type: 0 }, headerFooterStyled: true }
    await renderExport({ markdown: MARKDOWN, options, preferences: PREFERENCES })
    expect(calls.exporter[1].generate).toEqual({
      title: '',
      printOptimization: true,
      extraCss: 'css for pdf',
      toc: JSON.stringify(tocOf(MARKDOWN)),
      header: { type: 1 },
      footer: { type: 0 },
      headerFooterStyled: true
    })
  })

  it('refuses a type it does not know', async () => {
    await expect(renderExport({ markdown: '', options: { type: 'docx' }, preferences: PREFERENCES })).rejects.toThrow(
      'Invalid type to export: "docx".'
    )
    await expect(exportDocument({ markdown: '', options: { type: 'docx' }, preferences: PREFERENCES })).rejects.toThrow()
  })
})

describe('Export: what is done with the page', () => {
  it('hands a page to the main process to save', async () => {
    await exportDocument({ markdown: MARKDOWN, options: { type: 'styledHtml' }, preferences: PREFERENCES })
    await exportDocument({ markdown: MARKDOWN, options: { type: 'blogPost' }, preferences: PREFERENCES })
    expect(calls.store).toEqual([
      ['EXPORT', { type: 'styledHtml', content: '<html>styled</html>' }],
      ['EXPORT', { type: 'blogPost', content: '<html>post</html>' }]
    ])
    expect(calls.printer).toEqual([])
  })

  it('lays out a PDF in the window and asks for it at the page size chosen', async () => {
    const options = { type: 'pdf', pageSize: 'A4', pageSizeWidth: 210, pageSizeHeight: 297, isLandscape: false, fontSize: 12 }
    await exportDocument({ markdown: MARKDOWN, options, preferences: PREFERENCES })
    expect(calls.printer).toEqual([['render', '<html>styled</html>', true]])
    expect(calls.store).toEqual([
      ['EXPORT', { type: 'pdf', pageOptions: { pageSize: 'A4', pageSizeWidth: 210, pageSizeHeight: 297, isLandscape: false } }]
    ])
  })

  it('lays out a printout in the window and asks for it to be printed, then takes it away when told', async () => {
    await exportDocument({ markdown: MARKDOWN, options: { type: 'print' }, preferences: PREFERENCES })
    clearPrintout()
    expect(calls.printer).toEqual([['render', '<html>styled</html>', true], ['clear']])
    expect(calls.store).toEqual([['PRINT_RESPONSE']])
  })

  it('tells the user when an export fails, and clears a printout it began', async () => {
    failWith.error = new Error('no KaTeX')
    await exportDocument({ markdown: MARKDOWN, options: { type: 'blogPost' }, preferences: PREFERENCES })
    await exportDocument({ markdown: MARKDOWN, options: { type: 'pdf', htmlTitle: 'Notes' }, preferences: PREFERENCES })
    await exportDocument({ markdown: MARKDOWN, options: { type: 'print' }, preferences: PREFERENCES })
    expect(calls.store).toEqual([])
    expect(calls.notices).toEqual([
      { title: 'editor.export.failed {"type":"blog post"}', type: 'error', message: 'no KaTeX' },
      { title: 'editor.export.failed {"type":"PDF"}', type: 'error', message: 'editor.export.errorExporting {"type":"Notes"}' },
      { title: 'editor.print.failed', type: 'error', message: 'editor.print.error {"title":""}' }
    ])
    expect(calls.logs.map(([what]) => what)).toEqual([
      'Failed to export blog post:',
      'Failed to export document:',
      'Failed to export document:'
    ])
    expect(calls.printer).toEqual([['clear'], ['clear']])
  })
})

describe('Copy as HTML', () => {
  it('puts the HTML of the text on the clipboard as text, with the markdown options', () => {
    const written = []
    globalThis.window = { electron: { clipboard: { writeText: (text) => written.push(text) } } }
    try {
      expect(copyAsHtml('', PREFERENCES)).toBeNull()
      const html = copyAsHtml('*a*', PREFERENCES)
      expect(html).toBe('<p>*a*</p> {"superSubScript":true,"footnote":true,"isGitlabCompatibilityEnabled":false}')
      expect(written).toEqual([html])
    } finally {
      delete globalThis.window
    }
  })
})
