import { describe, expect, it } from 'vitest'
import { escapeHTML, unescapeHTML } from '@/util/html'

describe('escaping HTML', () => {
  it('writes & < > \' " as entities and reads them back', () => {
    const text = '<a x=\'1\'>&"'
    const escaped = escapeHTML(text)
    expect(escaped).toBe('&lt;a x=&#39;1&#39;&gt;&amp;&quot;')
    expect(unescapeHTML(escaped)).toBe(text)
  })
})
