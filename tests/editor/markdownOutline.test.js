// The sidebar's outline of a Markdown file: its top-level headings, with
// their level, their text as written, and their 1-based line.

import { describe, expect, it } from 'vitest'
import { outline } from '@/editor/languages/markdown'

describe('Markdown layer: outline', () => {
  it('lists # and underlined headings with level, title and line', () => {
    const text = '# One\n\nText\n\n## Two *em* ##\n\nThree\n-----\n\n###### Six\n'
    expect(outline(text)).toEqual([
      { level: 1, title: 'One', line: 1 },
      { level: 2, title: 'Two *em*', line: 5 },
      { level: 2, title: 'Three', line: 7 },
      { level: 6, title: 'Six', line: 10 }
    ])
  })

  it('leaves out # lines in code, math and front matter, and headings inside quotes and lists, as Muya did', () => {
    const text = '---\n# not\n---\n\n```\n# not\n```\n\n$$\n# not\n$$\n\n> # not\n\n- # not\n\n# Yes'
    expect(outline(text)).toEqual([{ level: 1, title: 'Yes', line: 17 }])
  })

  it('joins an underlined heading written over several lines, and keeps an empty heading', () => {
    expect(outline('Long\ntitle\n===\n\n#')).toEqual([
      { level: 1, title: 'Long title', line: 1 },
      { level: 1, title: '', line: 5 }
    ])
  })

  it('counts lines in a file with Windows line ends', () => {
    expect(outline('a\r\n\r\n# B\r\n')).toEqual([{ level: 1, title: 'B', line: 3 }])
  })
})
