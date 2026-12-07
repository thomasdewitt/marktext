// What the sanitizer lets through an export.

import { describe, expect, it } from 'vitest'
import { EXPORT_DOMPURIFY_CONFIG, escapeInBlockHtml } from '@/export/sanitize'

// Data attributes are stripped from exported HTML, with one
// exception that a published page depends on: the site's embed-resize.js
// reads `data-max-height` as the cap on an iframe that sizes itself to its
// content. Exporting without it made a capped embed grow to full height.
describe('iframe attributes the sanitizer lets through', () => {
  it('keeps data-max-height on export', () => {
    expect(EXPORT_DOMPURIFY_CONFIG.ALLOW_DATA_ATTR).toBe(false)
    expect(EXPORT_DOMPURIFY_CONFIG.ADD_ATTR).toContain('data-max-height')
  })

  it('still lets the iframe through at all', () => {
    expect(EXPORT_DOMPURIFY_CONFIG.ADD_TAGS).toContain('iframe')
    for (const attr of ['frameborder', 'loading', 'allowfullscreen']) {
      expect(EXPORT_DOMPURIFY_CONFIG.ADD_ATTR).toContain(attr)
    }
  })
})

describe('style, script and title elements', () => {
  it('escapes only their tags, so their text shows as text', () => {
    const escaped = escapeInBlockHtml('<script>const x = "<x>"</script>')
    expect(escaped).toContain('&lt;script&gt;')
    expect(escaped).toContain('&lt;/script&gt;')
    expect(escaped).toContain('const x = "<x>"')
  })
})
