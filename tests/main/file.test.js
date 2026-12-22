import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  showSaveDialogMock,
  showMessageBoxMock,
  writeMarkdownFileMock,
  existsMock,
  ipcOnMock,
  ipcEmitMock,
  webContentsSend,
  winIsDestroyed,
  webIsDestroyed,
  recommendTitleMock
} = vi.hoisted(() => ({
  showSaveDialogMock: vi.fn(),
  showMessageBoxMock: vi.fn(),
  writeMarkdownFileMock: vi.fn(),
  existsMock: vi.fn(),
  ipcOnMock: vi.fn(),
  ipcEmitMock: vi.fn(),
  webContentsSend: vi.fn(),
  winIsDestroyed: vi.fn(() => false),
  webIsDestroyed: vi.fn(() => false),
  recommendTitleMock: vi.fn(() => 'Untitled')
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/documents' },
  BrowserWindow: {
    fromWebContents: () => ({
      id: 42,
      isDestroyed: winIsDestroyed,
      webContents: {
        isDestroyed: webIsDestroyed,
        send: webContentsSend
      }
    })
  },
  dialog: {
    showSaveDialog: showSaveDialogMock,
    showMessageBox: showMessageBoxMock
  },
  shell: { openExternal: vi.fn() },
  ipcMain: { on: ipcOnMock, handle: vi.fn(), emit: ipcEmitMock, removeAllListeners: vi.fn() }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))

vi.mock('common/filesystem', () => ({
  isDirectory: () => false,
  isFile: () => true,
  exists: existsMock
}))

vi.mock('common/filesystem/paths', () => ({
  MARKDOWN_EXTENSIONS: ['md'],
  isMarkdownFile: (p) => p.endsWith('.md')
}))

vi.mock('../../src/main/filesystem', () => ({
  normalizeAndResolvePath: (p) => p,
  writeFile: vi.fn(async () => {})
}))

vi.mock('../../src/main/filesystem/markdown', () => ({
  writeMarkdownFile: writeMarkdownFileMock
}))

vi.mock('../../src/main/utils', () => ({
  getPath: (kind) => `/tmp/${kind}`,
  getRecommendTitleFromMarkdownString: recommendTitleMock
}))

vi.mock('../../src/main/i18n', () => ({
  t: (key) => key
}))

vi.mock('fs-extra', () => ({
  rename: vi.fn(async () => {})
}))

vi.mock('../../src/main/menu/actions/marktext', () => ({
  checkUpdates: vi.fn(),
  userSetting: vi.fn()
}))

vi.mock('../../src/main/menu/actions/view', () => ({
  showTabBar: vi.fn()
}))

vi.mock('../../src/main/commands', () => ({
  COMMANDS: {}
}))

vi.mock('../../src/main/config', () => ({
  EXTENSION_HASN: {},
  URL_REG: /^https?:/
}))

// A request as the renderer sends it (see src/main/filesystem/saveDocuments.js).
const request = (fields) => ({
  id: 'tab-1',
  revision: 3,
  filename: 'a.md',
  pathname: '',
  markdown: '# A',
  options: {},
  defaultPath: '',
  ...fields
})
const flush = () => new Promise((resolve) => setImmediate(resolve))
const handlerOf = (channel) => {
  const call = ipcOnMock.mock.calls.find(([name]) => name === channel)
  if (!call) throw new Error(`${channel} handler was not registered`)
  return call[1]
}

describe('mt::response-file-save', () => {
  let save

  beforeEach(async () => {
    vi.resetModules()
    ipcOnMock.mockReset()
    ipcEmitMock.mockReset()
    showSaveDialogMock.mockReset()
    showMessageBoxMock.mockReset()
    writeMarkdownFileMock.mockReset()
    existsMock.mockReset().mockResolvedValue(false)
    webContentsSend.mockReset()
    winIsDestroyed.mockReturnValue(false)
    webIsDestroyed.mockReturnValue(false)
    recommendTitleMock.mockReset().mockReturnValue('Untitled')

    await import('../../src/main/filesystem/saveDocuments')
    save = (fields) => handlerOf('mt::response-file-save')({ sender: {} }, request(fields))
  })

  it('writes to the existing pathname when one is provided', async () => {
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save({ pathname: '/tmp/project/a.md', options: { encoding: 'utf8' }, defaultPath: '/tmp/project' })

    expect(writeMarkdownFileMock).toHaveBeenCalledWith(
      '/tmp/project/a.md',
      '# A',
      { encoding: 'utf8' }
    )
    // The revision goes back with the news, so the renderer knows what was saved.
    expect(webContentsSend).toHaveBeenCalledWith('mt::tab-saved', { id: 'tab-1', revision: 3 })
    expect(webContentsSend).not.toHaveBeenCalledWith('mt::set-pathname', expect.anything())
  })

  it('falls through to dialog when no pathname and no defaultPath', async () => {
    showSaveDialogMock.mockResolvedValue({ filePath: '/tmp/picked.md', canceled: false })
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save()

    expect(showSaveDialogMock).toHaveBeenCalled()
    expect(writeMarkdownFileMock).toHaveBeenCalledWith('/tmp/picked.md', '# A', {})
    expect(webContentsSend).toHaveBeenCalledWith(
      'mt::set-pathname',
      expect.objectContaining({ pathname: '/tmp/picked.md', filename: 'picked.md' })
    )
    expect(webContentsSend).toHaveBeenCalledWith('mt::tab-saved', { id: 'tab-1', revision: 3 })
  })

  it('writes to a file without an extension at the name it has', async () => {
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save({ pathname: '/tmp/README' })
    expect(writeMarkdownFileMock).toHaveBeenCalledWith('/tmp/README', '# A', {})
  })

  it('uses defaultPath/project folder for autosave when the target file is free', async () => {
    // Directory exists, but the target file does NOT yet exist -> safe to autosave.
    existsMock.mockImplementation(async (p) => p === '/tmp/projectroot')
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save({ defaultPath: '/tmp/projectroot' })

    expect(showSaveDialogMock).not.toHaveBeenCalled()
    expect(writeMarkdownFileMock).toHaveBeenCalledWith(
      path.join('/tmp/projectroot', 'Untitled.md'),
      '# A',
      {}
    )
  })

  it('does NOT silently overwrite an existing project file; shows the save dialog instead', async () => {
    // Both the project directory AND the target file already exist on disk.
    // The autosave shortcut must be skipped so the user is prompted.
    existsMock.mockResolvedValue(true)
    showSaveDialogMock.mockResolvedValue({ filePath: undefined, canceled: true })
    await save({ defaultPath: '/tmp/projectroot' })

    // Save dialog was shown (prefilled with the project folder + recommend name)...
    expect(showSaveDialogMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        defaultPath: path.join('/tmp/projectroot', 'Untitled.md')
      })
    )
    // ...and because the user canceled it, nothing was written (no clobber).
    expect(writeMarkdownFileMock).not.toHaveBeenCalled()
  })

  it('sanitizes path separators in the recommend title so autosave cannot escape the project folder', async () => {
    // A heading like "# foo/bar" would otherwise make path.join escape into a
    // "foo" subdirectory. It must collapse to a single safe filename component.
    recommendTitleMock.mockReturnValue('foo/bar')
    existsMock.mockImplementation(async (p) => p === '/tmp/projectroot')
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save({ markdown: '# foo/bar\ntext', defaultPath: '/tmp/projectroot' })

    expect(writeMarkdownFileMock).toHaveBeenCalledWith(
      path.join('/tmp/projectroot', 'foo-bar.md'),
      '# foo/bar\ntext',
      {}
    )
  })

  it('returns silently when the save dialog is canceled', async () => {
    showSaveDialogMock.mockResolvedValue({ filePath: undefined, canceled: true })
    await save()

    expect(writeMarkdownFileMock).not.toHaveBeenCalled()
    expect(webContentsSend).not.toHaveBeenCalled()
  })

  it('reports tab-save-failure via safeSend when the write rejects', async () => {
    writeMarkdownFileMock.mockRejectedValue(new Error('EACCES'))
    await save({ pathname: '/tmp/a.md' })

    expect(webContentsSend).toHaveBeenCalledWith('mt::tab-save-failure', 'tab-1', 'EACCES')
  })

  it('does not call webContents.send when the window is destroyed mid-save', async () => {
    writeMarkdownFileMock.mockResolvedValue(undefined)
    winIsDestroyed.mockReturnValue(true)
    await save({ pathname: '/tmp/a.md' })

    expect(webContentsSend).not.toHaveBeenCalled()
  })

  it('appends .md when the picked filename has no extension', async () => {
    showSaveDialogMock.mockResolvedValue({ filePath: '/tmp/notes', canceled: false })
    writeMarkdownFileMock.mockResolvedValue(undefined)
    await save({ filename: null })

    expect(writeMarkdownFileMock).toHaveBeenCalledWith('/tmp/notes.md', '# A', {})
  })
})

describe('mt::response-file-save-as', () => {
  beforeEach(async () => {
    vi.resetModules()
    ipcOnMock.mockReset()
    ipcEmitMock.mockReset()
    showSaveDialogMock.mockReset()
    writeMarkdownFileMock.mockReset()
    webContentsSend.mockReset()
    winIsDestroyed.mockReturnValue(false)
    webIsDestroyed.mockReturnValue(false)
    recommendTitleMock.mockReset().mockReturnValue('Untitled')
    await import('../../src/main/filesystem/saveDocuments')
  })

  it('tracks the .md path (not the extension-less name) for an untitled Save As', async () => {
    // User types "notes" with no extension. The file is written to notes.md on
    // disk, so the tab, watcher, and recent-documents entry must all track
    // notes.md — never the extension-less "notes" that the dialog returned.
    showSaveDialogMock.mockResolvedValue({ filePath: '/tmp/notes', canceled: false })
    writeMarkdownFileMock.mockResolvedValue(undefined)
    const handler = handlerOf('mt::response-file-save-as')

    // pathname is null -> untitled tab (alreadyTracked === false).
    handler({ sender: {} }, request({ filename: 'Untitled' }))
    await flush()

    expect(writeMarkdownFileMock).toHaveBeenCalledWith('/tmp/notes.md', '# A', {})

    // Watcher + recent documents must point at the real file.
    expect(ipcEmitMock).toHaveBeenCalledWith('window-add-file-path', 42, '/tmp/notes.md')
    expect(ipcEmitMock).toHaveBeenCalledWith('menu-add-recently-used', '/tmp/notes.md')
    expect(ipcEmitMock).toHaveBeenCalledWith('window-file-saved', 42, '/tmp/notes.md')

    // Tab pathname/filename must be the .md name.
    expect(webContentsSend).toHaveBeenCalledWith('mt::set-pathname', {
      id: 'tab-1',
      pathname: '/tmp/notes.md',
      filename: 'notes.md'
    })
  })

  it('leaves an explicit extension untouched', async () => {
    showSaveDialogMock.mockResolvedValue({ filePath: '/tmp/notes.txt', canceled: false })
    writeMarkdownFileMock.mockResolvedValue(undefined)
    const handler = handlerOf('mt::response-file-save-as')

    handler({ sender: {} }, request({ filename: 'Untitled' }))
    await flush()

    expect(writeMarkdownFileMock).toHaveBeenCalledWith('/tmp/notes.txt', '# A', {})
    expect(webContentsSend).toHaveBeenCalledWith('mt::set-pathname', {
      id: 'tab-1',
      pathname: '/tmp/notes.txt',
      filename: 'notes.txt'
    })
  })
})

describe('mt::close-window-confirm', () => {
  beforeEach(async () => {
    vi.resetModules()
    ipcOnMock.mockReset()
    ipcEmitMock.mockReset()
    showSaveDialogMock.mockReset()
    showMessageBoxMock.mockReset()
    writeMarkdownFileMock.mockReset()
    existsMock.mockReset().mockResolvedValue(false)
    webContentsSend.mockReset()
    winIsDestroyed.mockReturnValue(false)
    webIsDestroyed.mockReturnValue(false)
    // Import for side effects; this registers the ipcMain.on handlers.
    await import('../../src/main/filesystem/saveDocuments')
  })

  it('closes the window when every save succeeds', async () => {
    showMessageBoxMock.mockResolvedValue({ response: 0 }) // user picked "Save"
    writeMarkdownFileMock.mockResolvedValue(undefined)
    const handler = handlerOf('mt::close-window-confirm')

    await handler({ sender: {} }, [
      { id: 't1', filename: 'a.md', pathname: '/tmp/a.md', markdown: 'A', options: {} },
      { id: 't2', filename: 'b.md', pathname: '/tmp/b.md', markdown: 'B', options: {} }
    ])

    expect(writeMarkdownFileMock).toHaveBeenCalledTimes(2)
    expect(ipcEmitMock).toHaveBeenCalledWith('window-close-by-id', 42)
  })

  it('gives two new documents with the same heading a file each', async () => {
    showMessageBoxMock.mockResolvedValue({ response: 0 })
    showSaveDialogMock.mockResolvedValue({ filePath: '/tmp/root/Notes 2.md', canceled: false })
    recommendTitleMock.mockReturnValue('Notes')
    const onDisk = new Set(['/tmp/root'])
    existsMock.mockImplementation(async (p) => onDisk.has(p))
    writeMarkdownFileMock.mockImplementation(async (p) => {
      onDisk.add(p)
    })

    await handlerOf('mt::close-window-confirm')({ sender: {} }, [
      request({ id: 't1', markdown: '# Notes\nfirst', defaultPath: '/tmp/root' }),
      request({ id: 't2', markdown: '# Notes\nsecond', defaultPath: '/tmp/root' })
    ])

    // The second finds the name taken, and asks.
    expect(writeMarkdownFileMock.mock.calls.map(([p]) => p)).toEqual(['/tmp/root/Notes.md', '/tmp/root/Notes 2.md'])
    expect(ipcEmitMock).toHaveBeenCalledWith('window-close-by-id', 42)
  })

  it('does NOT close the window when a save fails and the user keeps the window open', async () => {
    showMessageBoxMock
      .mockResolvedValueOnce({ response: 0 }) // user picked "Save"
      .mockResolvedValueOnce({ response: 1 }) // user picked "Keep open" after failure
    writeMarkdownFileMock
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('EACCES'))
    const handler = handlerOf('mt::close-window-confirm')

    await handler({ sender: {} }, [
      { id: 't1', filename: 'a.md', pathname: '/tmp/a.md', markdown: 'A', options: {} },
      { id: 't2', filename: 'b.md', pathname: '/tmp/b.md', markdown: 'B', options: {} }
    ])

    // The failed-save dialog must have been shown.
    expect(showMessageBoxMock).toHaveBeenCalledTimes(2)
    // And the window MUST NOT have been closed.
    const closeCalls = ipcEmitMock.mock.calls.filter((c) => c[0] === 'window-close-by-id')
    expect(closeCalls).toEqual([])
    // The renderer was notified of the failed tab.
    expect(webContentsSend).toHaveBeenCalledWith('mt::tab-save-failure', 't2', 'EACCES')
  })

  it('closes the window after a save failure if the user explicitly opts to close anyway', async () => {
    showMessageBoxMock
      .mockResolvedValueOnce({ response: 0 }) // user picked "Save"
      .mockResolvedValueOnce({ response: 0 }) // user picked "Close" after failure
    writeMarkdownFileMock.mockRejectedValue(new Error('EACCES'))
    const handler = handlerOf('mt::close-window-confirm')

    await handler({ sender: {} }, [
      { id: 't1', filename: 'a.md', pathname: '/tmp/a.md', markdown: 'A', options: {} }
    ])

    const closeCalls = ipcEmitMock.mock.calls.filter((c) => c[0] === 'window-close-by-id')
    expect(closeCalls).toEqual([['window-close-by-id', 42]])
  })

  it('does nothing when the user cancels the unsaved-files dialog', async () => {
    showMessageBoxMock.mockResolvedValue({ response: 2 }) // user picked "Cancel"
    const handler = handlerOf('mt::close-window-confirm')

    await handler({ sender: {} }, [
      { id: 't1', filename: 'a.md', pathname: '/tmp/a.md', markdown: 'A', options: {} }
    ])

    expect(writeMarkdownFileMock).not.toHaveBeenCalled()
    const closeCalls = ipcEmitMock.mock.calls.filter((c) => c[0] === 'window-close-by-id')
    expect(closeCalls).toEqual([])
  })

  it('closes immediately when the user picks "Don\'t Save"', async () => {
    showMessageBoxMock.mockResolvedValue({ response: 1 }) // "Don't Save"
    const handler = handlerOf('mt::close-window-confirm')

    await handler({ sender: {} }, [
      { id: 't1', filename: 'a.md', pathname: '/tmp/a.md', markdown: 'A', options: {} }
    ])

    expect(writeMarkdownFileMock).not.toHaveBeenCalled()
    expect(ipcEmitMock).toHaveBeenCalledWith('window-close-by-id', 42)
  })
})
