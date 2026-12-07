// headingIds gives the ids an export writes on its headings.

import { describe, expect, it } from 'vitest'
import marked from 'common/marked'
import { headingIds } from 'common/marked/headingIds'

/** The ids of the headings of `markdown` in an export. */
const exportedIds = (markdown) =>
  [...marked(markdown, { headerIds: true }).matchAll(/<h\d id="([^"]*)"/g)].map((match) => match[1])

describe('heading ids', () => {
  it('are the ids an export gives the same headings, a repeated one numbered', () => {
    const headings = [
      'Introduction',
      'Q&A section',
      'The **bold** and `code` part',
      'Math $x^2$ here',
      'A [link](https://x.org) and a [reference][ref]',
      'Café au lait',
      'Introduction',
      'Introduction'
    ]
    const markdown = headings.map((text) => `## ${text}\n\nText.\n`).join('\n') + '\n[ref]: https://r.org\n'
    const ids = headingIds(headings, markdown)
    expect(ids).toEqual(exportedIds(markdown))
    expect(ids[0]).toBe('introduction')
    expect(ids[1]).toBe('qa-section')
    expect(ids.slice(-2)).toEqual(['introduction-1', 'introduction-2'])
  })
})
