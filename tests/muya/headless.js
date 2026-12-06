// Muya's ContentState without a browser: just enough of a DOM for PrismJS, KaTeX and
// the editor's modules to load, and a stand-in for the Muya instance. Rendering does
// nothing; importing, exporting and editing the block tree work as in the app.
//
//   import { loadMuya } from './headless'
//   const muya = await loadMuya()          // in a beforeEach or at the top of a test
//   const cs = muya.createContentState({ footnote: true })
//   muya.roundTrip(cs, '# Title\n')

import { vi } from 'vitest'

const noop = () => {}

class MockElement {
  constructor() {
    this.classList = { add: () => {}, remove: () => {}, contains: () => false }
    this.style = {}
    this.children = []
    this.childNodes = []
    this.tagName = 'DIV'
    this.innerHTML = ''
    this.textContent = ''
    this.attributes = {}
  }

  setAttribute() {}
  getAttribute() {
    return null
  }

  querySelectorAll() {
    return []
  }

  querySelector() {
    return null
  }

  appendChild(child) {
    return child
  }

  removeChild(child) {
    return child
  }

  addEventListener() {}
  removeEventListener() {}
  cloneNode() {
    return new MockElement()
  }

  closest() {
    return null
  }

  getElementsByClassName() {
    return []
  }

  getElementsByTagName() {
    return []
  }
}

const makeMockElement = () => ({
  classList: { add: noop, remove: noop, contains: () => false },
  setAttribute: noop,
  getAttribute: () => null,
  querySelectorAll: () => [],
  querySelector: () => null,
  closest: () => null,
  children: [],
  childNodes: [],
  appendChild: noop,
  removeChild: noop,
  style: {},
  tagName: 'DIV',
  innerHTML: ''
})

/** Install the stub DOM as globals. `platform` is what navigator.platform says. */
export const installDom = ({ platform = 'Linux' } = {}) => {
  global.Element = global.Element || MockElement
  global.HTMLElement = global.HTMLElement || MockElement
  global.Text = global.Text || class Text { constructor(t) { this.textContent = t } }
  global.self = global.self || globalThis
  const doc = {
    createElement: () => makeMockElement(),
    createElementNS: () => makeMockElement(),
    createTextNode: (t) => ({ textContent: t, nodeType: 3 }),
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementsByTagName: () => [],
    getSelection: () => null,
    head: makeMockElement(),
    body: makeMockElement(),
    currentScript: null
  }
  global.document = doc
  global.window = {
    navigator: { platform, userAgent: '' },
    document: doc,
    getComputedStyle: () => ({}),
    getSelection: () => null,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    requestAnimationFrame: (cb) => globalThis.setTimeout(cb, 0),
    Prism: undefined
  }
  return doc
}

/**
 * Install the stub DOM, (re)load the editor's modules and return helpers bound to them.
 * `vi.resetModules()` first, so each call gets modules that saw the new globals.
 */
export const loadMuya = async ({ platform } = {}) => {
  installDom({ platform })
  vi.resetModules()
  const ContentState = (await import('../../src/muya/lib/contentState/index.js')).default
  const ExportMarkdown = (await import('../../src/muya/lib/utils/exportMarkdown.js')).default
  const EventCenter = (await import('../../src/muya/lib/eventHandler/event.js')).default
  const { MUYA_DEFAULT_OPTION } = await import('../../src/muya/lib/config/index.js')

  /** A ContentState over a stand-in Muya; `opts` override the editor's default options. */
  const createContentState = (opts = {}) => {
    const options = { ...MUYA_DEFAULT_OPTION, ...opts }
    const muya = {
      options,
      eventCenter: new EventCenter(),
      container: global.document.createElement('div'),
      dispatchChange: noop,
      dispatchSelectionChange: noop,
      dispatchSelectionFormats: noop
    }
    return new ContentState(muya, options)
  }

  /** The markdown the block tree would save. */
  const exportMarkdown = (cs) =>
    new ExportMarkdown(cs.getBlocks(), cs.listIndentation, cs.isGitlabCompatibilityEnabled).generate()

  /** Load `markdown` into `cs` and return what it would save. */
  const roundTrip = (cs, markdown) => {
    cs.importMarkdown(markdown)
    return exportMarkdown(cs)
  }

  return { ContentState, ExportMarkdown, EventCenter, MUYA_DEFAULT_OPTION, createContentState, exportMarkdown, roundTrip }
}
