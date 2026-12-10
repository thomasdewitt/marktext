import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Hoisted shared state for mocks.
const { storeBacking, ipcMainEmitter } = vi.hoisted(() => ({
  storeBacking: { value: {} },
  ipcMainEmitter: new (require('node:events').EventEmitter)()
}))

vi.mock('electron', () => {
  return {
    app: { getLocale: () => 'en-US' },
    BrowserWindow: { fromWebContents: () => ({ webContents: { send: vi.fn() } }) },
    ipcMain: ipcMainEmitter,
    nativeTheme: { shouldUseDarkColors: false }
  }
})

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))

vi.mock('electron-store', () => {
  return {
    default: class FakeStore {
      get store() {
        return { ...storeBacking.value }
      }

      get(key) {
        return storeBacking.value[key]
      }

      set(keyOrObject, value) {
        if (typeof keyOrObject === 'object') {
          Object.assign(storeBacking.value, keyOrObject)
        } else {
          storeBacking.value[keyOrObject] = value
        }
      }

      delete(key) {
        delete storeBacking.value[key]
      }
    }
  }
})

describe('Preference IPC and setItem', () => {
  let Preference
  let staticDir
  let prefsDir

  beforeEach(async () => {
    vi.resetModules()
    storeBacking.value = {}
    ipcMainEmitter.removeAllListeners()

    // Static defaults must exist before init() reads it.
    staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-static-'))
    prefsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-prefs-'))
    fs.writeFileSync(
      path.join(staticDir, 'preference.json'),
      JSON.stringify({
        autoSave: false,
        language: 'en'
      })
    )
    global.__static = staticDir
    ;({ default: Preference } = await import('../../src/main/preferences/index.js'))
  })

  afterEach(() => {
    fs.rmSync(staticDir, { recursive: true, force: true })
    fs.rmSync(prefsDir, { recursive: true, force: true })
    delete global.__static
  })

  it('cmd-toggle-autosave actually flips the autoSave value', () => {
    const prefs = new Preference({ preferencesPath: prefsDir })
    prefs.setItem('autoSave', false)

    ipcMainEmitter.emit('mt::cmd-toggle-autosave', {})
    expect(prefs.getItem('autoSave')).toBe(true)

    ipcMainEmitter.emit('mt::cmd-toggle-autosave', {})
    expect(prefs.getItem('autoSave')).toBe(false)
  })
})

describe('Preferences saved by an older version', () => {
  let prefsDir

  beforeEach(() => {
    vi.resetModules()
    ipcMainEmitter.removeAllListeners()
    prefsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-prefs-'))
    global.__static = path.resolve(__dirname, '../../static')
  })

  afterEach(() => {
    fs.rmSync(prefsDir, { recursive: true, force: true })
    delete global.__static
  })

  it('that name a removed theme follow the system', async () => {
    const defaults = JSON.parse(fs.readFileSync(path.join(global.__static, 'preference.json'), 'utf8'))
    const saved = { ...defaults, theme: 'one-dark', autoSwitchTheme: 0 }
    delete saved.appearance
    storeBacking.value = saved
    fs.writeFileSync(path.join(prefsDir, 'preferences.json'), JSON.stringify(saved))

    const { default: Preference } = await import('../../src/main/preferences/index.js')
    const prefs = new Preference({ preferencesPath: prefsDir })

    expect(prefs.getItem('appearance')).toBe('system')
    expect(prefs.getAll()).not.toHaveProperty('theme')
    expect(prefs.getAll()).not.toHaveProperty('autoSwitchTheme')
  })

  it('start new users on following the system, whatever the system is now', async () => {
    storeBacking.value = {}
    const { default: Preference } = await import('../../src/main/preferences/index.js')
    const prefs = new Preference({ preferencesPath: prefsDir })
    expect(prefs.getItem('appearance')).toBe('system')
  })
})
