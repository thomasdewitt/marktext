// Every name the Format and Paragraph menus and the command palette send
// reaches a command of the Markdown layer. (Paragraph > Ordered List once sent
// a name nothing listened for.)

import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { languageLayer } from '@/editor/languages'

const namesSent = (file, pattern) => [...new Set([...fs.readFileSync(file, 'utf8').matchAll(pattern)].map((m) => m[1]))]

const FORMAT_MENU = namesSent('src/main/menu/actions/format.js', /format\(win, '([^']+)'\)/g)
const PARAGRAPH_MENU = namesSent('src/main/menu/actions/paragraph.js', /transformEditorElement\(win, '([^']+)'\)/g)
const PALETTE_FORMATS = namesSent('src/renderer/src/commands/index.js', /bus\.emit\('format', '([^']+)'\)/g)
const PALETTE_PARAGRAPHS = namesSent('src/renderer/src/commands/index.js', /bus\.emit\('paragraph', '([^']+)'\)/g)

describe('Markdown layer: the names the menus send', () => {
  const layer = languageLayer('markdown')

  it('finds the names (the patterns still match the senders)', () => {
    expect(FORMAT_MENU.length).toBeGreaterThanOrEqual(12)
    expect(PARAGRAPH_MENU.length).toBeGreaterThanOrEqual(20)
    expect(PALETTE_FORMATS.length).toBeGreaterThanOrEqual(12)
    expect(PALETTE_PARAGRAPHS.length).toBeGreaterThanOrEqual(20)
  })

  it('has a command for every Format name', () => {
    for (const name of [...FORMAT_MENU, ...PALETTE_FORMATS]) expect(typeof layer.format[name], name).toBe('function')
  })

  it('has a command for every Paragraph name', () => {
    for (const name of [...PARAGRAPH_MENU, ...PALETTE_PARAGRAPHS]) expect(typeof layer.paragraph[name], name).toBe('function')
  })
})
