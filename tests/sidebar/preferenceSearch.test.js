import { describe, expect, it, vi } from 'vitest'

vi.mock('@/assets/icons/pref_general.svg', () => ({ default: 'icon' }))
vi.mock('@/assets/icons/pref_editor.svg', () => ({ default: 'icon' }))
vi.mock('@/assets/icons/pref_markdown.svg', () => ({ default: 'icon' }))
vi.mock('@/assets/icons/pref_theme.svg', () => ({ default: 'icon' }))
vi.mock('@/assets/icons/pref_key_binding.svg', () => ({ default: 'icon' }))
vi.mock('@/i18n', () => ({ t: (key) => `<${key}>` }))

const { getTranslatedSearchContent } = await import('@/prefComponents/sideBar/config')
const schema = (await import('../../src/main/preferences/schema.json')).default

describe('preference search', () => {
  const items = getTranslatedSearchContent()
  const byKey = Object.fromEntries(items.map((item) => [item.key, item]))

  it('offers the settings that have a page, and not the others', () => {
    expect(byKey.autoSave).toBeDefined()
    expect(byKey.customCss).toBeUndefined()
    expect(byKey.watcherUsePolling).toBeUndefined()
    expect(items.length).toBe(Object.keys(schema).length - 10)
  })

  it('splits a description into its category and what the setting does', () => {
    expect(byKey.autoSave).toMatchObject({
      categoryEn: 'General',
      category: '<preferences.search.categories.general>',
      preference: '<preferences.search.items.autoSave>',
      routeCategory: 'general'
    })
    expect(byKey.autoSave.preferenceEn).toBe(schema.autoSave.description.split('--')[1])
  })

  it('reads a description with a single dash too', () => {
    expect(byKey.footnote).toMatchObject({
      categoryEn: 'Markdown',
      preferenceEn: "Enable pandoc's markdown extension footnote.",
      routeCategory: 'markdown'
    })
  })
})
