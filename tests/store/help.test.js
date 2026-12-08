import dayjs from 'dayjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('store/help document state helpers', () => {
  let help

  beforeEach(async () => {
    vi.resetModules()
    global.window = {}
    vi.doMock('../../src/renderer/src/i18n', () => ({
      i18n: {
        global: {
          t: (key) => key
        }
      }
    }))
    help = await import('../../src/renderer/src/store/help')
  })

  it('creates dated blank filenames and increments duplicate suffixes', () => {
    const base = dayjs().format('M-D-YY')
    const tabs = [
      { pathname: '', filename: base },
      { pathname: '', filename: `${base} 2` },
      { pathname: '/saved/path.md', filename: base }
    ]

    const file = help.getBlankFileState(tabs, 'utf16le', 'crlf', null)

    expect(file.filename).toBe(`${base} 3`)
    expect(file.encoding.encoding).toBe('utf16le')
    expect(file.adjustLineEndingOnSave).toBe(true)
    expect(file.markdown).toBe('')
  })

  it("numbers today's note after a space when the name is taken", () => {
    expect(help.nextDatedName(new Set(), '12-7-26')).toBe('12-7-26')
    expect(help.nextDatedName(new Set(['12-7-26']), '12-7-26')).toBe('12-7-26 2')
    expect(help.nextDatedName(new Set(['12-7-26', '12-7-26 2', '12-7-26 blog']), '12-7-26')).toBe('12-7-26 3')
    expect(help.nextDatedName(new Set(['12-7-26 blog', '12-6-26']), '12-7-26')).toBe('12-7-26')
  })

  it('extracts save options from file state', () => {
    const options = help.getOptionsFromState({
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      ignored: true
    })

    expect(options).toEqual({
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false
    })
  })

  it('builds single file and document states with toc defaults', () => {
    const fileState = help.getFileStateFromData({
      markdown: '# A',
      filename: 'a.md',
      pathname: '/tmp/a.md',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false
    })
    expect(fileState.tocList).toBeNull()

    const doc = help.createDocumentState({
      markdown: '# B',
      filename: 'b.md',
      pathname: '/tmp/b.md',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      tocList: [{ content: 'B', lvl: 1 }]
    })

    expect(doc.tocList).toEqual([{ content: 'B', lvl: 1 }])
  })

  it('keeps explicit id when provided to getSingleFileState', () => {
    const state = help.getSingleFileState({
      id: 'fixed-id',
      markdown: '',
      filename: 'x.md',
      pathname: '/tmp/x.md',
      options: {
        encoding: { encoding: 'utf8', isBom: false },
        lineEnding: 'lf',
        adjustLineEndingOnSave: false
      }
    })

    expect(state.id).toBe('fixed-id')
  })

  it('logs line ending mismatch assertion errors', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    help.createDocumentState({
      markdown: '',
      filename: 'x.md',
      pathname: '',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: true
    })

    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})
