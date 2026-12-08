import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  appendFilenameMatches,
  buildFilenameRegex,
  collectProjectFiles,
  compareSearchResults,
  locateHitLine,
  parseDateFromFilename
} from '../../src/renderer/src/components/sideBar/searchUtils'

describe('searchUtils', () => {
  it('parses journal date filenames', () => {
    expect(parseDateFromFilename('1-2-24.md')).toMatchObject({ time: expect.any(Number) })
    expect(parseDateFromFilename('13-2-24.md')).toBeNull()
    expect(parseDateFromFilename('2-30-24.md')).toBeNull()
    expect(parseDateFromFilename('2-29-24.md')).toMatchObject({ time: expect.any(Number) })
    expect(parseDateFromFilename('2-29-23.md')).toBeNull()
    expect(parseDateFromFilename('12-6-26-2.md')).toEqual(parseDateFromFilename('12-6-26.md'))
    expect(parseDateFromFilename('12-6-26_draft.md')).toEqual(parseDateFromFilename('12-6-26.md'))
    expect(parseDateFromFilename('12-6-26 blog.md')).toEqual(parseDateFromFilename('12-6-26.md'))
    expect(parseDateFromFilename('12-6-26.tex')).toEqual(parseDateFromFilename('12-6-26.md'))
    expect(parseDateFromFilename('12-6-2026.md')).toBeNull()
    expect(parseDateFromFilename('12-6-265.md')).toBeNull()
  })

  it('puts a numbered note right under the bare note of its date', () => {
    const results = ['12-6-26-10.md', '12-7-26.md', '12-6-26-2.md', 'Recipes.md', '12-6-26.md', '11-27-26.md']
      .map((name) => ({ filePath: `/notes/${name}`, matches: [] }))
    results.sort((a, b) => compareSearchResults(a, b, path))
    expect(results.map((item) => path.basename(item.filePath))).toEqual(
      ['Recipes.md', '12-7-26.md', '12-6-26.md', '12-6-26-2.md', '12-6-26-10.md', '11-27-26.md']
    )
  })

  it('sorts dated filenames by newest first', () => {
    const results = [
      { filePath: '/notes/1-2-24.md', matches: [] },
      { filePath: '/notes/1-1-24.md', matches: [] }
    ]

    results.sort((a, b) => compareSearchResults(a, b, path))
    expect(results.map((item) => path.basename(item.filePath))).toEqual(['1-2-24.md', '1-1-24.md'])
  })

  it('sorts non-dated files before dated journal files', () => {
    const results = [
      { filePath: '/notes/2-1-24.md', matches: [] },
      { filePath: '/notes/alpha.md', matches: [] }
    ]

    results.sort((a, b) => compareSearchResults(a, b, path))
    expect(results.map((item) => path.basename(item.filePath))).toEqual(['alpha.md', '2-1-24.md'])
  })

  it('collects markdown files recursively', () => {
    const tree = {
      files: [{ isDocument: true, pathname: '/a.md' }, { isDocument: false, pathname: '/skip.txt' }],
      folders: [
        {
          files: [{ isDocument: true, pathname: '/nested/b.md' }],
          folders: []
        }
      ]
    }

    expect(collectProjectFiles(tree)).toEqual(['/a.md', '/nested/b.md'])
  })

  it('builds safe regex for plain text search', () => {
    const { regex, error } = buildFilenameRegex('a+b', {
      isCaseSensitive: false,
      isWholeWord: false,
      isRegexp: false
    })

    expect(error).toBeUndefined()
    expect(regex.test('a+b.md')).toBe(true)
    expect(regex.test('ab.md')).toBe(false)
  })

  it('returns regex errors for invalid regexp patterns', () => {
    const { regex, error } = buildFilenameRegex('(', {
      isCaseSensitive: false,
      isWholeWord: false,
      isRegexp: true
    })

    expect(regex).toBeNull()
    expect(error).toBeInstanceOf(Error)
  })

  it('supports whole-word filename matching', () => {
    const { regex } = buildFilenameRegex('note', {
      isCaseSensitive: false,
      isWholeWord: true,
      isRegexp: false
    })

    expect(regex.test('note.md')).toBe(true)
    regex.lastIndex = 0
    expect(regex.test('notebook.md')).toBe(false)
  })

  it('adds filename matches and merges with existing content matches', () => {
    const projectTree = {
      pathname: '/notes',
      files: [
        { isDocument: true, pathname: '/notes/today.md' },
        { isDocument: true, pathname: '/notes/topic.md' }
      ],
      folders: []
    }

    const existing = [
      {
        filePath: '/notes/topic.md',
        matches: [{ matchText: 'body', lineText: 'body', range: [[0, 0], [0, 4]] }]
      }
    ]

    const { results, error } = appendFilenameMatches({
      results: existing,
      projectTree,
      keyword: 'to',
      isCaseSensitive: false,
      isWholeWord: false,
      isRegexp: false,
      pathApi: path
    })

    expect(error).toBeUndefined()
    expect(results).toHaveLength(2)
    const topic = results.find((item) => item.filePath === '/notes/topic.md')
    const today = results.find((item) => item.filePath === '/notes/today.md')
    expect(topic.matches.length).toBeGreaterThan(1)
    expect(today.matches.length).toBeGreaterThan(0)
  })

  it('returns unchanged results when no project folder is open', () => {
    const input = [{ filePath: '/tmp/a.md', matches: [] }]
    const output = appendFilenameMatches({
      results: input,
      projectTree: null,
      keyword: 'a',
      isCaseSensitive: false,
      isWholeWord: false,
      isRegexp: false,
      pathApi: path
    })

    expect(output.results).toBe(input)
  })
})

describe("locateHitLine (a search hit's line in an open tab)", () => {
  const text = ['# Title', '', '- item', '- item', '', 'target line', '', 'target line', ''].join('\n')

  it('returns the reported line when the text there matches', () => {
    expect(locateHitLine(text, 'target line', 5)).toBe(5)
  })

  it('finds the line when the tab has fewer or more lines than the file', () => {
    expect(locateHitLine(text, '# Title', 3)).toBe(0)
    expect(locateHitLine(text, '- item', 0)).toBe(2)
  })

  it('takes the occurrence nearest to the reported line', () => {
    expect(locateHitLine(text, 'target line', 8)).toBe(7)
    expect(locateHitLine(text, 'target line', 4)).toBe(5)
  })

  it('ignores a carriage return left on the searched line', () => {
    expect(locateHitLine(text, 'target line\r', 5)).toBe(5)
  })

  it('reports a line that is no longer in the text', () => {
    expect(locateHitLine(text, 'deleted since the search ran', 2)).toBe(-1)
  })
})
