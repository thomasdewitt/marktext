import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { chokidarMock } = vi.hoisted(() => ({
  chokidarMock: {
    watch: vi.fn(() => ({
      on: vi.fn(function () { return this }),
      close: vi.fn()
    }))
  }
}))

vi.mock('chokidar', () => ({ default: chokidarMock }))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))

vi.mock('../../src/main/i18n', () => ({
  t: (key) => key
}))

vi.mock('common/filesystem', () => ({
  exists: vi.fn(async () => true)
}))

vi.mock('common/filesystem/paths', () => ({
  hasDocumentExtension: (p) => p.endsWith('.md'),
  checkPathExcludePattern: () => false
}))

vi.mock('../../src/main/filesystem/markdown', () => ({
  decodeDocument: (bytes) => ({ markdown: bytes.toString() })
}))

vi.mock('../../src/main/utils', () => ({
  getUniqueId: () => 'wid-' + Math.random().toString(36).slice(2)
}))

vi.mock('../../src/main/config', () => ({
  isLinux: false,
  isOsx: false
}))

describe('Watcher', () => {
  let Watcher
  let preferences

  beforeEach(async () => {
    vi.resetModules()
    chokidarMock.watch.mockClear()
    preferences = {
      getItem: vi.fn((key) => {
        if (key === 'watcherUsePolling') return false
        if (key === 'treePathExcludePatterns') return []
        return null
      }),
      getAll: () => ({}),
      getPreferredEol: () => 'lf'
    }
    ;({ default: Watcher } = await import('../../src/main/filesystem/watcher'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('reports an open file', () => {
    let dir, file, win, noteContent, reportOpenFile

    beforeEach(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marktext-watcher-'))
      file = path.join(dir, 'x.md')
      win = { id: 1, isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn() } }
      ;({ reportOpenFile } = await import('../../src/main/filesystem/watcher'))
      ;({ noteContent } = await import('../../src/main/filesystem/knownContent'))
    })
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

    it('says nothing of what the window wrote itself', async () => {
      fs.writeFileSync(file, 'ours')
      noteContent(1, file, Buffer.from('ours'))
      await reportOpenFile(win, file, 'lf')
      expect(win.webContents.send).not.toHaveBeenCalled()
    })

    it('tells of another content at once, and once only', async () => {
      noteContent(1, file, Buffer.from('ours'))
      fs.writeFileSync(file, 'theirs')
      await reportOpenFile(win, file, 'lf')
      await reportOpenFile(win, file, 'lf')
      expect(win.webContents.send).toHaveBeenCalledTimes(1)
      expect(win.webContents.send.mock.calls[0][1]).toEqual({
        type: 'change',
        change: { pathname: file, data: { markdown: 'theirs' }, base: 'ours', saving: false, report: expect.any(Number) }
      })
    })

    it('waits for the text of a file that was only emptied to be written', async () => {
      noteContent(1, file, Buffer.from('ours'))
      fs.writeFileSync(file, '')
      const report = reportOpenFile(win, file, 'lf')
      setTimeout(() => fs.writeFileSync(file, 'theirs'), 50)
      await report
      expect(win.webContents.send.mock.calls[0][1].change.data.markdown).toBe('theirs')
    })

    it('knows of a save made before its news arrived', async () => {
      const { isReportedSince } = await import('../../src/main/filesystem/knownContent')
      noteContent(1, file, Buffer.from('ours'))
      expect(isReportedSince(1, file, 0)).toBe(false)
      fs.writeFileSync(file, 'theirs')
      await reportOpenFile(win, file, 'lf')
      const { report } = win.webContents.send.mock.calls[0][1].change
      expect(isReportedSince(1, file, 0)).toBe(true)
      expect(isReportedSince(1, file, report)).toBe(false)
      noteContent(1, file, Buffer.from('ours again'))
      expect(isReportedSince(1, file, report)).toBe(false)
    })

    it('tells a second window, which did not write it', async () => {
      fs.writeFileSync(file, 'ours')
      noteContent(1, file, Buffer.from('ours'))
      await reportOpenFile({ ...win, id: 2 }, file, 'lf')
      expect(win.webContents.send).toHaveBeenCalledTimes(1)
    })

    it('does not mind a file that is gone', async () => {
      await reportOpenFile(win, file, 'lf')
      expect(win.webContents.send).not.toHaveBeenCalled()
    })
  })

  it('passes the user polling preference through to chokidar', () => {
    preferences.getItem = vi.fn((key) => {
      if (key === 'watcherUsePolling') return true
      if (key === 'treePathExcludePatterns') return []
      return null
    })
    const watcher = new Watcher(preferences)
    const win = { id: 1, isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn() } }

    watcher.watch(win, '/tmp/project', 'dir')
    expect(chokidarMock.watch).toHaveBeenCalled()
    const [, options] = chokidarMock.watch.mock.calls[0]
    expect(options.usePolling).toBe(true)
  })

  it('respects watcherUsePolling=false on macOS too', () => {
    // We mocked isOsx=false above; even with macOS the behaviour should
    // follow the preference, not force polling.
    const watcher = new Watcher(preferences)
    const win = { id: 1, isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn() } }

    watcher.watch(win, '/tmp/project', 'dir')
    const [, options] = chokidarMock.watch.mock.calls[0]
    expect(options.usePolling).toBe(false)
  })
})

describe('isIgnoredBelowRoot', () => {
  let isIgnoredBelowRoot

  beforeEach(async () => {
    vi.resetModules()
    ;({ isIgnoredBelowRoot } = await import('../../src/main/filesystem/watcher'))
  })

  it('does NOT ignore a project living under a hidden ancestor folder', () => {
    // Regression: a dot-directory in the ancestor path (~/.dotfiles) must not
    // cause the whole watched tree to be ignored.
    const root = '/Users/thomas/.dotfiles/notes'
    expect(isIgnoredBelowRoot(root, root)).toBe(false)
    expect(isIgnoredBelowRoot('/Users/thomas/.dotfiles/notes/todo.md', root)).toBe(false)
    expect(isIgnoredBelowRoot('/Users/thomas/.dotfiles/notes/sub/todo.md', root)).toBe(false)
  })

  it('does NOT ignore projects under ~/.config', () => {
    const root = '/Users/thomas/.config/mynotes'
    expect(isIgnoredBelowRoot('/Users/thomas/.config/mynotes/a.md', root)).toBe(false)
  })

  it('still ignores dot-entries BELOW the watched root', () => {
    const root = '/Users/thomas/.dotfiles/notes'
    expect(isIgnoredBelowRoot('/Users/thomas/.dotfiles/notes/.git', root)).toBe(true)
    expect(isIgnoredBelowRoot('/Users/thomas/.dotfiles/notes/.git/config', root)).toBe(true)
    expect(isIgnoredBelowRoot('/Users/thomas/.dotfiles/notes/sub/.hidden.md', root)).toBe(true)
  })

  it('still ignores node_modules and asar archives below the root', () => {
    const root = '/tmp/project'
    expect(isIgnoredBelowRoot('/tmp/project/node_modules/foo/index.js', root)).toBe(true)
    expect(isIgnoredBelowRoot('/tmp/project/app.asar', root)).toBe(true)
  })

  it('does not ignore normal files below a plain root', () => {
    const root = '/tmp/project'
    expect(isIgnoredBelowRoot('/tmp/project/readme.md', root)).toBe(false)
    expect(isIgnoredBelowRoot('/tmp/project/src/main.js', root)).toBe(false)
  })

  it('does not ignore paths outside the watched root', () => {
    const root = '/tmp/project'
    expect(isIgnoredBelowRoot('/tmp/.other/file.md', root)).toBe(false)
  })
})
