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
})
