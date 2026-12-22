import { describe, expect, it } from 'vitest'
import { inTurn } from '../../src/main/filesystem/inTurn'

const after = (ms, act) => () => new Promise((resolve) => setTimeout(() => resolve(act()), ms))

describe('inTurn', () => {
  it('keeps the order asked for on one path, however long each task takes', async () => {
    const done = []
    await Promise.all([
      inTurn('/a', after(20, () => done.push('slow, first'))),
      inTurn('/a', after(0, () => done.push('fast, second')))
    ])
    expect(done).toEqual(['slow, first', 'fast, second'])
  })

  it('does not hold up another path', async () => {
    const done = []
    await Promise.all([
      inTurn('/a', after(20, () => done.push('a'))),
      inTurn('/b', after(0, () => done.push('b')))
    ])
    expect(done).toEqual(['b', 'a'])
  })

  it('goes on after a task that failed, and reports the failure to its caller', async () => {
    const failed = inTurn('/a', async () => {
      throw new Error('disk full')
    })
    const next = inTurn('/a', async () => 'written')
    await expect(failed).rejects.toThrow('disk full')
    await expect(next).resolves.toBe('written')
  })
})
