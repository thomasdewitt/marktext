/**
 * HTML in a document loads as ordinary paragraphs of its source text
 * (src/muya/lib/utils/importMarkdown.js), not as HTML blocks, and is written back
 * unchanged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Stub DOM globals required by PrismJS/KaTeX before any imports
class MockElement {
  constructor () {
    this.classList = { add: () => {}, remove: () => {}, contains: () => false }
    this.style = {}
    this.children = []
    this.childNodes = []
    this.tagName = 'DIV'
    this.innerHTML = ''
    this.textContent = ''
    this.attributes = {}
  }
  setAttribute () {}
  getAttribute () { return null }
  querySelectorAll () { return [] }
  querySelector () { return null }
  appendChild (c) { return c }
  removeChild (c) { return c }
  addEventListener () {}
  removeEventListener () {}
  cloneNode () { return new MockElement() }
  closest () { return null }
  getElementsByClassName () { return [] }
  getElementsByTagName () { return [] }
}

global.Element = global.Element || MockElement
global.HTMLElement = global.HTMLElement || MockElement
global.Text = global.Text || class Text { constructor (t) { this.textContent = t } }
global.self = global.self || globalThis

// Minimal globals needed by muya modules (PrismJS, KaTeX, etc.)
const makeMockElement = () => ({
  classList: { add: vi.fn(), remove: vi.fn() },
  setAttribute: vi.fn(),
  getAttribute: () => null,
  querySelectorAll: () => [],
  querySelector: () => null,
  children: [],
  childNodes: [],
  appendChild: vi.fn(),
  removeChild: vi.fn(),
  style: {},
  tagName: 'DIV',
  innerHTML: ''
})

const mockDoc = {
  createElement: () => makeMockElement(),
  createElementNS: () => makeMockElement(),
  createTextNode: (t) => ({ textContent: t, nodeType: 3 }),
  querySelectorAll: () => [],
  querySelector: () => null,
  getElementsByTagName: () => [],
  head: makeMockElement(),
  body: makeMockElement(),
  currentScript: null
}

beforeEach(() => {
  global.document = mockDoc
  global.window = {
    navigator: { platform: 'Linux', userAgent: '' },
    document: mockDoc,
    getComputedStyle: () => ({}),
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    requestAnimationFrame: (cb) => globalThis.setTimeout(cb, 0),
    Prism: undefined
  }
})

let ContentState, ExportMarkdown, EventCenter, MUYA_DEFAULT_OPTION

beforeEach(async () => {
  vi.resetModules()

  const contentStateMod = await import('../../src/muya/lib/contentState/index.js')
  ContentState = contentStateMod.default

  const exportMod = await import('../../src/muya/lib/utils/exportMarkdown.js')
  ExportMarkdown = exportMod.default

  const eventMod = await import('../../src/muya/lib/eventHandler/event.js')
  EventCenter = eventMod.default

  const configMod = await import('../../src/muya/lib/config/index.js')
  MUYA_DEFAULT_OPTION = configMod.MUYA_DEFAULT_OPTION
})

/** Create a minimal ContentState for headless testing */
function createContentState (opts = {}) {
  const options = { ...MUYA_DEFAULT_OPTION, ...opts }
  const container = global.document.createElement('div')
  const mockMuya = {
    options,
    eventCenter: new EventCenter(),
    container,
    dispatchChange: vi.fn(),
    dispatchSelectionChange: vi.fn()
  }
  return new ContentState(mockMuya, options)
}

/** Import markdown then export it back */
function roundTrip (cs, markdown) {
  cs.importMarkdown(markdown)
  return exportMarkdown(cs)
}

/** Export current blocks to markdown string */
function exportMarkdown (cs) {
  const blocks = cs.getBlocks()
  return new ExportMarkdown(
    blocks,
    cs.listIndentation,
    cs.isGitlabCompatibilityEnabled
  ).generate()
}

const paragraphTexts = (cs) =>
  cs.getBlocks().map((b) => (b.type === 'p' ? b.children[0].text : `<${b.type}${b.functionType ? ':' + b.functionType : ''}>`))

const IFRAME = '<iframe src="plots/a.html" width="800" height="420" frameborder="0" loading="lazy"></iframe>'

describe('HTML loads as paragraphs', () => {
  const cases = {
    'an iframe alone': `Above.\n\n${IFRAME}\n\nBelow.\n`,
    'an iframe with text after it on its line': `Above.\n\n${IFRAME}What if there is a boundary?\n\nBelow.\n`,
    'an iframe with text on the next line': `Above.\n\n${IFRAME}\nA standard result is that $X(t)$ grows.\n\nBelow.\n`,
    'a div around paragraphs': 'Above.\n\n<div class="note">\n\nInside *the* div.\n\n</div>\n\nBelow.\n',
    'details with a summary': '<details>\n<summary>More</summary>\n\nHidden text.\n\n</details>\n',
    'a comment': 'Above.\n\n<!-- a comment -->\n\nBelow.\n'
  }
  for (const [name, markdown] of Object.entries(cases)) {
    it(`writes back ${name} unchanged, with no HTML block`, () => {
      const cs = createContentState()
      expect(roundTrip(cs, markdown)).toBe(markdown)
      expect(paragraphTexts(cs).filter((text) => text.startsWith('<figure'))).toEqual([])
    })
  }

  it('makes one paragraph per stretch between blank lines', () => {
    const cs = createContentState()
    cs.importMarkdown(`${IFRAME}\nNext line.\n\n<div>\n\nInside.\n\n</div>\n`)
    expect(paragraphTexts(cs)).toEqual([`${IFRAME}\nNext line.`, '<div>', 'Inside.', '</div>'])
  })
})
