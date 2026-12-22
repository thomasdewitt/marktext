// A document from opening to closing, as the editor store sees it: when a tab
// counts as saved, what a save sends, and what a closed tab leaves behind.
// The main process is played by the test: `sent` is what it was sent, and
// `fromMain` delivers its answers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const { handlers, busEmit, preferences, project } = vi.hoisted(() => ({
  handlers: {},
  busEmit: vi.fn(),
  preferences: {},
  project: {}
}))

vi.mock('../../src/renderer/src/bus', () => ({ default: { emit: busEmit, on: vi.fn(), off: vi.fn() } }))
vi.mock('../../src/renderer/src/services/notification', () => ({ default: { notify: vi.fn() } }))
vi.mock('../../src/renderer/src/i18n', () => ({ i18n: { global: { t: (key) => key } } }))
vi.mock('../../src/renderer/src/store/preferences', () => ({ usePreferencesStore: () => preferences }))
vi.mock('../../src/renderer/src/store/project', () => ({ useProjectStore: () => project }))
vi.mock('../../src/renderer/src/store/layout', () => ({
  useLayoutStore: () => ({ SET_LAYOUT: vi.fn(), DISPATCH_LAYOUT_MENU_ITEMS: vi.fn() })
}))
vi.mock('../../src/renderer/src/store/index', () => ({ useMainStore: () => ({}) }))
vi.mock('../../src/renderer/src/commands', () => ({
  FileEncodingCommand: class {},
  LineEndingCommand: class {},
  QuickOpenCommand: class {}
}))

let store
let send
let invoke

/** The messages sent to the main process on `channel`, as argument lists. */
const sent = (channel) => send.mock.calls.filter(([name]) => name === channel).map(([, ...args]) => args)
const fromMain = (channel, ...args) => handlers[channel](null, ...args)

const open = (pathname, markdown = 'text\n') => {
  store.NEW_TAB_WITH_CONTENT({
    markdownDocument: {
      markdown,
      pathname,
      filename: pathname.replace(/^.*\//, ''),
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false
    }
  })
  return store.tabs.find((tab) => tab.pathname === pathname)
}
const type = (tab, markdown) => store.LISTEN_FOR_CONTENT_CHANGE({ id: tab.id, markdown })
const save = () => {
  fromMain('mt::editor-ask-file-save')
  return sent('mt::response-file-save').at(-1)[0]
}
/** The main process wrote what a save sent. */
const written = ({ id, revision }) => fromMain('mt::tab-saved', { id, revision })

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  setActivePinia(createPinia())
  busEmit.mockReset()
  for (const key of Object.keys(handlers)) delete handlers[key]
  Object.assign(preferences, { autoSave: false, autoSaveDelay: 1000, defaultEncoding: 'utf8', endOfLine: 'lf' })
  Object.assign(project, { projectTree: null, activeItem: {} })

  send = vi.fn()
  invoke = vi.fn(async () => ({}))
  global.marktext = { env: { windowId: 1 } }
  global.window = {
    navigator: { userAgent: 'vitest' },
    fileUtils: { isSamePathSync: (a, b) => a === b, readdir: async () => [] },
    path: {
      sep: '/',
      dirname: (p) => p.replace(/\/[^/]*$/, ''),
      basename: (p) => p.replace(/^.*\//, ''),
      join: (...parts) => parts.join('/'),
      resolve: (...parts) => parts.join('/'),
      normalize: (p) => p
    },
    electron: {
      ipcRenderer: {
        on: (name, handler) => {
          handlers[name] = handler
        },
        send,
        invoke
      }
    }
  }

  const { useEditorStore } = await import('../../src/renderer/src/store/editor')
  store = useEditorStore()
  store.LISTEN()
})

afterEach(() => vi.useRealTimers())

describe('when a tab counts as saved', () => {
  it('once the text it holds is the text that was written', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    expect(tab.isSaved).toBe(false)
    written(save())
    expect(tab.isSaved).toBe(true)
  })

  it('not when more was typed while the save was being written', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    const request = save()
    type(tab, 'edited, and more\n')
    written(request)
    expect(tab.isSaved).toBe(false)
  })

  it('not when its line ending was changed while the save was being written', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    const request = save()
    fromMain('mt::set-line-ending', 'crlf')
    written(request)
    expect(tab.isSaved).toBe(false)
  })

  it('not because the file was renamed from the title bar', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    fromMain('mt::set-pathname', { id: tab.id, pathname: '/notes/b.md', filename: 'b.md' })
    expect(tab.pathname).toBe('/notes/b.md')
    expect(tab.isSaved).toBe(false)
  })

  it('not because the file was renamed in the sidebar', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    store.RENAME_IF_NEEDED({ src: '/notes/a.md', dest: '/notes/b.md' })
    expect(tab.pathname).toBe('/notes/b.md')
    expect(tab.isSaved).toBe(false)
    // The main process watches the file under its new name.
    expect(sent('mt::window-tab-moved')).toEqual([[{ from: '/notes/a.md', to: '/notes/b.md' }]])
  })
})

describe('auto save', () => {
  beforeEach(() => {
    preferences.autoSave = true
  })

  it('writes what was typed while the save before it was being written', () => {
    const tab = open('/notes/a.md')
    type(tab, 'one\n')
    vi.advanceTimersByTime(1000)
    const [first] = sent('mt::response-file-save').at(-1)
    type(tab, 'one two\n')
    written(first)
    vi.advanceTimersByTime(1000)

    const saves = sent('mt::response-file-save')
    expect(saves).toHaveLength(2)
    expect(saves[1][0].markdown).toBe('one two\n')
  })

  it('writes to the file\'s new name after a rename, not to the old one', () => {
    const tab = open('/notes/a.md')
    type(tab, 'edited\n')
    fromMain('mt::set-pathname', { id: tab.id, pathname: '/notes/b.md', filename: 'b.md' })
    vi.advanceTimersByTime(1000)

    const saves = sent('mt::response-file-save')
    expect(saves).toHaveLength(1)
    expect(saves[0][0].pathname).toBe('/notes/b.md')
  })
})

describe('a file changed by another program', () => {
  const data = (markdown) => ({ markdown, filename: 'a.md', encoding: { encoding: 'utf8', isBom: false }, lineEnding: 'lf', adjustLineEndingOnSave: false })
  const changed = (base, markdown, saving = false) =>
    fromMain('mt::update-file', { type: 'change', change: { pathname: '/notes/a.md', base, data: data(markdown), saving } })
  const BASE = 'one\n\ntwo\n\nthree\n'

  it('is taken as it is when nothing is unsaved', () => {
    const tab = open('/notes/a.md', BASE)
    changed(BASE, 'other\n')
    expect([tab.markdown, tab.isSaved, tab.notifications.length]).toEqual(['other\n', true, 0])
  })

  it('is merged with unsaved changes elsewhere in the text, which stay unsaved until saved', () => {
    preferences.autoSave = true
    const tab = open('/notes/a.md', BASE)
    type(tab, 'one, mine\n\ntwo\n\nthree\n')
    changed(BASE, 'one\n\ntwo\n\nthree, theirs\n')
    const both = 'one, mine\n\ntwo\n\nthree, theirs\n'
    expect([tab.markdown, tab.isSaved, tab.notifications.length]).toEqual([both, false, 0])
    expect(sent('mt::response-file-save')).toHaveLength(0)
    vi.advanceTimersByTime(1000)
    expect(sent('mt::response-file-save').at(-1)[0].markdown).toBe(both)
  })

  it('that put off a save is merged and then saved, without auto save too', () => {
    const tab = open('/notes/a.md', BASE)
    type(tab, 'one, mine\n\ntwo\n\nthree\n')
    changed(BASE, 'one\n\ntwo\n\nthree, theirs\n', true)
    expect(sent('mt::response-file-save')).toHaveLength(1)
  })

  it('asks when both changed the same line, and merges nothing until answered', () => {
    preferences.autoSave = true
    const tab = open('/notes/a.md', BASE)
    const mine = 'one, mine\n\ntwo\n\nthree\n'
    type(tab, mine)
    changed(BASE, 'one, theirs\n\ntwo\n\nthree\n')
    expect([tab.markdown, tab.isSaved, tab.notifications.length]).toEqual([mine, false, 1])
    changed('one, theirs\n\ntwo\n\nthree\n', 'one, theirs\n\ntwo\n\nthree, theirs\n')
    expect([tab.markdown, tab.notifications.length]).toEqual([mine, 1])
    vi.advanceTimersByTime(5000)
    expect(sent('mt::response-file-save')).toHaveLength(0)
  })
})

describe('a new note named for today', () => {
  beforeEach(() => {
    project.projectTree = { pathname: '/notes' }
  })

  it('is saved into the open folder as it is by then', async () => {
    await store.NEW_UNTITLED_TAB({})
    type(store.currentFile, 'first words')
    vi.advanceTimersByTime(500)
    const [[request]] = sent('mt::response-file-save')
    expect(request).toMatchObject({ id: store.currentFile.id, markdown: 'first words', defaultPath: '/notes' })
  })

  it('makes no file when its tab was closed first', async () => {
    await store.NEW_UNTITLED_TAB({})
    store.FORCE_CLOSE_TAB(store.currentFile)
    vi.advanceTimersByTime(500)
    expect(sent('mt::response-file-save')).toEqual([])
  })
})

describe('closing tabs', () => {
  it('brings the next tab to the front, or the one before the last', () => {
    const [a, b, c] = ['/n/a.md', '/n/b.md', '/n/c.md'].map((pathname) => open(pathname))
    store.UPDATE_CURRENT_FILE(b)
    store.CLOSE_TABS([b.id])
    expect(store.currentFile.id).toBe(c.id)
    store.CLOSE_TABS([c.id])
    expect(store.currentFile.id).toBe(a.id)
    store.CLOSE_TABS([a.id])
    expect(store.currentFile).toEqual({})
    expect(store.listToc).toEqual([])
  })

  it('stays near the closed tab when several are closed at once', () => {
    const [a, b, c, d] = ['/n/a.md', '/n/b.md', '/n/c.md', '/n/d.md'].map((pathname) => open(pathname))
    store.UPDATE_CURRENT_FILE(c)
    store.CLOSE_TABS([a.id, c.id])
    expect(store.tabs.map((tab) => tab.id)).toEqual([b.id, d.id])
    expect(store.currentFile.id).toBe(d.id)
  })

  it('leaves the tab in front alone when another one is closed', () => {
    const [a, b] = ['/n/a.md', '/n/b.md'].map((pathname) => open(pathname))
    store.UPDATE_CURRENT_FILE(a)
    busEmit.mockReset()
    store.CLOSE_TABS([b.id])
    expect(store.currentFile.id).toBe(a.id)
    expect(busEmit).not.toHaveBeenCalledWith('file-changed', expect.anything())
  })

  // "Don't Save" in the question about unsaved changes arrives here.
  it('builds the PDF again without the discarded text of a chapter', () => {
    const paper = open('/paper/main.tex')
    const chapter = open('/paper/chapter.tex')
    paper.latex = { root: '/paper/main.tex' }
    chapter.latex = { root: '/paper/main.tex' }
    type(chapter, 'a change to throw away')
    invoke.mockClear()

    fromMain('mt::force-close-tabs-by-id', [chapter.id])

    const builds = invoke.mock.calls.filter(([name]) => name === 'mt::latex-build')
    expect(builds).toHaveLength(1)
    expect(builds[0][1]).toMatchObject({ tabId: paper.id, unsaved: [] })
  })
})
