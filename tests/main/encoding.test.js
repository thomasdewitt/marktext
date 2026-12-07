import { describe, expect, it } from 'vitest'
import iconv from 'iconv-lite'
import { guessEncoding } from '../../src/main/filesystem/encoding'

describe('what encoding a file is read in', () => {
  it('is UTF-8 for ASCII and for valid UTF-8', () => {
    expect(guessEncoding(Buffer.from('plain'))).toEqual({ encoding: 'utf8', isBom: false })
    expect(guessEncoding(Buffer.from('Café à Zürich 🌩', 'utf8'))).toEqual({ encoding: 'utf8', isBom: false })
    expect(guessEncoding(Buffer.alloc(0))).toEqual({ encoding: 'utf8', isBom: false })
  })

  it('follows a byte order mark', () => {
    expect(guessEncoding(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toEqual({ encoding: 'utf8', isBom: true })
    expect(guessEncoding(Buffer.from([0xff, 0xfe, 0x61, 0x00]))).toEqual({ encoding: 'utf16le', isBom: true })
  })

  it('is Latin-1 for bytes that are not UTF-8, and those bytes come back on a save', () => {
    // Every byte value, so also the ones Windows-1252 leaves undefined.
    const bytes = Buffer.from([...Array(256).keys()].filter((byte) => byte !== 0x0d))
    const { encoding } = guessEncoding(bytes)
    expect(encoding).toBe('latin1')
    expect(iconv.encode(iconv.decode(bytes, encoding), encoding).equals(bytes)).toBe(true)
  })
})
