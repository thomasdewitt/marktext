import { describe, expect, it } from 'vitest'
import { isSamePathSync } from '../../src/common/filesystem/paths'

describe('whether two paths name one file', () => {
  it('holds for the same name with its accents composed and decomposed', () => {
    const composed = '/papers/chapitres/première.tex'.normalize('NFC')
    const decomposed = composed.normalize('NFD')
    expect(composed).not.toBe(decomposed)
    expect(isSamePathSync(composed, decomposed)).toBe(true)
  })
  it('does not hold for different names', () => {
    expect(isSamePathSync('/papers/a.tex', '/papers/b.tex')).toBe(false)
    expect(isSamePathSync('/papers/a.tex', '')).toBe(false)
  })
})
