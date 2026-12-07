// What a Cmd/Ctrl+click on \url or \href follows (languages/latex/links.js).

import { describe, expect, it } from 'vitest'
import { linkAt } from '@/editor/languages/latex/links'
import { latexState } from './latexHelpers'

/** What a click at `|` in `text` follows, and the link's source; null when nothing. */
const follows = (text) => {
  const at = text.indexOf('|')
  const state = latexState(text.replace('|', ''), 0)
  const link = linkAt(state, at)
  return link && [link.href, state.sliceDoc(link.from, link.to)]
}

describe('LaTeX: the link a Cmd/Ctrl+click follows', () => {
  it('follows \\url from the command or its address', () => {
    expect(follows('See \\u|rl{https://x.org/a} now.')).toEqual(['https://x.org/a', '\\url{https://x.org/a}'])
    expect(follows('See \\url{https://x.org/|a} now.')).toEqual(['https://x.org/a', '\\url{https://x.org/a}'])
  })

  it('follows \\href from its address or its text, braces nested in the text', () => {
    const link = ['https://x.org', '\\href{https://x.org}{the \\textbf{paper}}']
    expect(follows('See \\href{https://x.org}{the \\textbf{pa|per}}.')).toEqual(link)
    expect(follows('See \\href{https://x|.org}{the \\textbf{paper}}.')).toEqual(link)
    expect(follows('\\href {a.pdf} {the fi|le}')).toEqual(['a.pdf', '\\href {a.pdf} {the file}'])
  })

  it('reads \\#, \\%, \\& and \\_ in the address as the characters', () => {
    expect(follows('\\href{https://x.org/a\\_b?c=1\\&d=50\\%\\#top}{li|nk}')).toEqual([
      'https://x.org/a_b?c=1&d=50%#top',
      '\\href{https://x.org/a\\_b?c=1\\&d=50\\%\\#top}{link}'
    ])
  })

  it('follows nothing beside a link, in an unfinished one, or in verbatim text', () => {
    expect(follows('Se|e \\url{https://x.org} now.')).toBeNull()
    expect(follows('See \\url{https://x.org} n|ow.')).toBeNull()
    expect(follows('\\href{https://x.org}{unfin|ished')).toBeNull()
    expect(follows('\\url{}|')).toBeNull()
    expect(follows('\\begin{verbatim}\n\\url{https://x.o|rg}\n\\end{verbatim}')).toBeNull()
  })
})
