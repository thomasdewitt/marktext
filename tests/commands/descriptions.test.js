import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

globalThis.window = {}
const { descriptionKey } = await import('../../src/renderer/src/commands/descriptions')
const en = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../static/locales/en.json'), 'utf8'))
const lookup = (key) => key.split('.').reduce((node, part) => node?.[part], en)

describe('command descriptions', () => {
  it('are found by the command id', () => {
    expect(descriptionKey('file.save-as')).toBe('commands.file.saveAs')
    expect(descriptionKey('file.export-file.pdf')).toBe('commands.file.exportFilePdf')
    expect(descriptionKey('tabs.switchToFirst')).toBe('commands.tabs.switchToFirst')
    expect(descriptionKey('file.close')).toBe('commands.file.closeTab')
  })

  it('exist in English for every command that does not carry its own', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/renderer/src/commands/index.js'), 'utf8')
    const ids = [...source.matchAll(/^\s+id: '([\w.-]+)',\n(?!\s+description:)/gm)].map((match) => match[1])
    expect(ids.length).toBeGreaterThan(50)
    const missing = ids.filter((id) => typeof lookup(descriptionKey(id)) !== 'string')
    expect(missing).toEqual([])
  })

  it('name every choice the Theme menu offers, as the menu does', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/renderer/src/commands/index.js'), 'utf8')
    const table = /THEME_DESCRIPTION_KEYS = \{([^}]*)\}/.exec(source)[1]
    const palette = [...table.matchAll(/(\w+): '([\w.]+)'/g)].map((match) => [match[1], match[2]])
    const menu = fs.readFileSync(path.resolve(__dirname, '../../src/main/menu/templates/theme.js'), 'utf8')
    const offered = [...menu.matchAll(/\{ value: '(\w+)', label: '([\w.]+)' \}/g)].map((match) => [match[1], match[2]])
    expect(offered.map(([value]) => value)).toEqual(['system', 'light', 'dark'])
    expect(palette).toEqual(offered)
    expect(offered.filter(([, key]) => typeof lookup(key) !== 'string')).toEqual([])
  })
})
