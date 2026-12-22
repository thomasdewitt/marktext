import { describe, expect, it } from 'vitest'
import { mergeText } from '../../src/renderer/src/util/mergeText'

const base = 'one\n\ntwo\n\nthree\n'

describe('mergeText', () => {
  it('takes both changes when they are in different places', () => {
    expect(mergeText(base, 'one, mine\n\ntwo\n\nthree\n', 'one\n\ntwo\n\nthree, theirs\n')).toBe('one, mine\n\ntwo\n\nthree, theirs\n')
    expect(mergeText(base, 'one\n\ntwo\n\nthree, mine\n', 'zero\n\none\n\nthree\n')).toBe('zero\n\none\n\nthree, mine\n')
  })

  it('gives the other text when one side changed nothing', () => {
    expect(mergeText(base, base, 'new\n')).toBe('new\n')
    expect(mergeText(base, 'new\n', base)).toBe('new\n')
    expect(mergeText('', '', '')).toBe('')
  })

  it('does not choose between two changes of one line, or of neighbours', () => {
    expect(mergeText(base, 'one, mine\n\ntwo\n\nthree\n', 'one, theirs\n\ntwo\n\nthree\n')).toBe(null)
    expect(mergeText('a\nb\nc', 'A\nb\nc', 'a\nB\nc')).toBe(null)
    expect(mergeText(base, base + 'mine\n', base + 'theirs\n')).toBe(null)
    expect(mergeText(base, 'one\n\ntwo, mine\n\nthree\n', 'one\n')).toBe(null)
  })

  it('takes a change both made once', () => {
    expect(mergeText(base, 'one!\n\ntwo\n\nthree\n', 'one!\n\ntwo\n\nthree?\n')).toBe('one!\n\ntwo\n\nthree?\n')
  })

  it('keeps every line apart, however many there are', () => {
    const lines = Array.from({ length: 58000 }, (_, i) => `line ${i}`)
    const change = (at, text) => lines.map((line, i) => (i === at ? text : line)).join('\n')
    const merged = mergeText(lines.join('\n'), change(56000, 'mine'), change(100, 'theirs')).split('\n')
    expect([merged.length, merged[100], merged[56000], merged[57999]]).toEqual([58000, 'theirs', 'mine', 'line 57999'])
  })

  // Random edits of a few lines: whatever is merged holds both sides' changes
  // and loses no line that neither side touched.
  it('loses nothing over many random edits', () => {
    let seed = 7
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n
    let merges = 0
    for (let round = 0; round < 400; round++) {
      const lines = Array.from({ length: 30 }, (_, i) => `l${i}`)
      const edit = (name) => {
        const at = random(30)
        const kind = random(3)
        const next = [...lines]
        if (kind === 0) next[at] = `${name} changed`
        else if (kind === 1) next.splice(at, 0, `${name} added`)
        else next.splice(at, 1)
        return next
      }
      const [mine, theirs] = [edit('mine'), edit('theirs')]
      const merged = mergeText(lines.join('\n'), mine.join('\n'), theirs.join('\n'))
      if (merged === null) continue
      merges++
      const has = new Set(merged.split('\n'))
      for (const line of [...mine, ...theirs]) {
        const goneFromOne = lines.includes(line) && !(mine.includes(line) && theirs.includes(line))
        expect(has.has(line)).toBe(!goneFromOne)
      }
    }
    expect(merges).toBeGreaterThan(300)
  })
})
