import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/main/config', () => ({
  URL_REG: /^http(s)?:\/\/([a-z0-9\-._~]+\.[a-z]{2,}|[0-9.]+|localhost|\[[a-f0-9.:]+\])(:[0-9]{1,5})?(\/[\S]+)?/i
}))

const { linkTarget } = await import('../../src/main/filesystem/linkTarget')

describe('what a link points at', () => {
  it('web and mail addresses go to the system', () => {
    expect(linkTarget('https://example.org/a#b', '/notes')).toEqual({ external: 'https://example.org/a#b' })
    expect(linkTarget('mailto:someone@example.org', '/notes')).toEqual({ external: 'mailto:someone@example.org' })
  })

  it('other schemes are not opened', () => {
    expect(linkTarget('file:///etc/passwd', '/notes')).toBe(null)
    expect(linkTarget('javascript:alert(1)', '/notes')).toBe(null)
    expect(linkTarget('ftp://example.org/x', '/notes')).toBe(null)
    expect(linkTarget('mailto:', '/notes')).toBe(null)
  })

  it('a relative path starts from the folder of the document', () => {
    expect(linkTarget('other.md', '/notes')).toEqual({ pathname: '/notes/other.md', fragment: '' })
    expect(linkTarget('../data/table.csv', '/notes/2026')).toEqual({ pathname: '/notes/data/table.csv', fragment: '' })
    expect(linkTarget('/abs/file.pdf', '/notes')).toEqual({ pathname: '/abs/file.pdf', fragment: '' })
  })

  it('the part after # is not part of the file name', () => {
    expect(linkTarget('other.md#section-two', '/notes')).toEqual({ pathname: '/notes/other.md', fragment: 'section-two' })
  })

  it('percent escapes are read, and a name with a lone % is kept as written', () => {
    expect(linkTarget('my%20notes.md', '/notes')).toEqual({ pathname: '/notes/my notes.md', fragment: '' })
    expect(linkTarget('100%.md', '/notes')).toEqual({ pathname: '/notes/100%.md', fragment: '' })
  })

  it('nothing to open: no target, or a relative path in a document not saved yet', () => {
    expect(linkTarget('', '/notes')).toBe(null)
    expect(linkTarget(undefined, '/notes')).toBe(null)
    expect(linkTarget('#only-a-fragment', '/notes')).toBe(null)
    expect(linkTarget('other.md', null)).toBe(null)
  })
})
