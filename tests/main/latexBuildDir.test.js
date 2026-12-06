import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { buildDirFor, cacheRoot, pruneBuildDirs, useBuildDir } from '../../src/main/latex/buildDir'

const DAY = 24 * 60 * 60 * 1000

describe('cacheRoot', () => {
  it('is in the cache folder of each platform', () => {
    expect(cacheRoot({}, 'linux', '/home/t')).toBe('/home/t/.cache/marktext/latex')
    expect(cacheRoot({ XDG_CACHE_HOME: '/x' }, 'linux', '/home/t')).toBe('/x/marktext/latex')
    expect(cacheRoot({}, 'darwin', '/Users/t')).toBe('/Users/t/Library/Caches/marktext/latex')
  })

  it('is replaced by MARKTEXT_LATEX_CACHE', () => {
    expect(cacheRoot({ MARKTEXT_LATEX_CACHE: '/elsewhere' }, 'linux', '/home/t')).toBe('/elsewhere')
  })
})

describe('buildDirFor', () => {
  it('names the folder after the document and tells two main.tex apart', () => {
    const a = buildDirFor('/papers/one/main.tex', '/cache')
    const b = buildDirFor('/papers/two/main.tex', '/cache')
    expect(path.basename(a)).toMatch(/^main-[0-9a-f]{12}$/)
    expect(a).not.toBe(b)
    expect(buildDirFor('/papers/one/main.tex', '/cache')).toBe(a)
  })

  it('keeps odd characters out of the folder name', () => {
    expect(path.basename(buildDirFor('/p/my paper (v2).tex', '/cache'))).toMatch(/^my_paper_v2_-[0-9a-f]{12}$/)
  })
})

describe('build folders on disk', () => {
  let root
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'mt-latex-cache-'))
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('records which document a folder belongs to', async () => {
    const dir = await useBuildDir('/papers/one/main.tex', root)
    expect(await fs.readFile(path.join(dir, 'source.txt'), 'utf8')).toBe('/papers/one/main.tex\n')
  })

  it('removes folders unused for longer than the limit, and only those', async () => {
    const old = await useBuildDir('/papers/old/main.tex', root)
    const recent = await useBuildDir('/papers/recent/main.tex', root)
    const stranger = path.join(root, 'not-ours')
    await fs.mkdir(stranger)
    const now = Date.now()
    const longAgo = new Date(now - 61 * DAY)
    await fs.utimes(path.join(old, 'last-used'), longAgo, longAgo)
    await fs.utimes(stranger, longAgo, longAgo)

    const removed = await pruneBuildDirs(root, 60, now)

    expect(removed).toEqual([old])
    expect((await fs.readdir(root)).sort()).toEqual([path.basename(recent), 'not-ours'].sort())
  })

  it('a build makes an old folder recent again', async () => {
    const dir = await useBuildDir('/papers/one/main.tex', root)
    const longAgo = new Date(Date.now() - 61 * DAY)
    await fs.utimes(path.join(dir, 'last-used'), longAgo, longAgo)
    await useBuildDir('/papers/one/main.tex', root)
    expect(await pruneBuildDirs(root, 60)).toEqual([])
  })

  it('has nothing to remove when the cache does not exist yet', async () => {
    expect(await pruneBuildDirs(path.join(root, 'missing'))).toEqual([])
  })
})
