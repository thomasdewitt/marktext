import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }))

import { historyOf, textIn } from '../../src/main/git'

describe('the committed versions of a document', () => {
  let dir
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir })
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marktext-git-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('lists each commit that touched it, newest first, through a rename', async () => {
    git('init', '-q')
    write('notes/old name.md', 'one\ntwo\nthree\n')
    write('other.md', 'x\n')
    git('add', '.')
    git('commit', '-qm', 'first')
    write('other.md', 'y\n')
    git('commit', '-qam', 'not this one')
    git('mv', 'notes/old name.md', 'notes/ünï.md')
    git('commit', '-qm', 'renamed')
    write('notes/ünï.md', 'one\r\ntwo\r\nfour\r\n')
    git('commit', '-qam', 'changed: "quoted"')

    const pathname = path.join(dir, 'notes/ünï.md')
    const { commits, reason } = await historyOf(pathname)
    expect(reason).toBeUndefined()
    expect(commits.map(({ subject, file }) => [subject, file])).toEqual([
      ['changed: "quoted"', 'notes/ünï.md'],
      ['renamed', 'notes/ünï.md'],
      ['first', 'notes/old name.md']
    ])
    // With the line endings the editor has.
    expect(await textIn(pathname, commits[0])).toBe('one\ntwo\nfour\n')
    expect(await textIn(pathname, commits[2])).toBe('one\ntwo\nthree\n')
  })

  it('says why there is none', async () => {
    write('a.md', 'a\n')
    const pathname = path.join(dir, 'a.md')
    expect(await historyOf(pathname)).toEqual({ commits: [], reason: 'no-repository' })
    git('init', '-q')
    expect(await historyOf(pathname)).toEqual({ commits: [], reason: 'not-committed' })
    write('b.md', 'b\n')
    git('add', 'b.md')
    git('commit', '-qm', 'b')
    expect(await historyOf(pathname)).toEqual({ commits: [], reason: 'not-committed' })
  })

  it('reads nothing but a commit', async () => {
    await expect(textIn(path.join(dir, 'a.md'), { hash: '--help', file: 'a.md' })).rejects.toThrow('Not a commit')
  })
})
