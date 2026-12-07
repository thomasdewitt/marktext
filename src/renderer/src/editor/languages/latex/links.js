// What a LaTeX link points to, for following it (../links.js): the address
// of `\url{address}` and of `\href{address}{text}`, clicked anywhere on the
// command, its address or its text. `\#`, `\%`, `\&`, `\_`, `\$` and `\~` in
// the address stand for the character. Nothing in verbatim text is a link.

import { latexStructure } from './structure'
import { openLinks } from '../links'

const COMMAND = /\\(url|href)\s*(?=\{)/g

/** The index just past the brace group that opens at `text[at]`, or -1 when it does not close on the line. */
const groupEnd = (text, at) => {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return i + 1
  }
  return -1
}

/**
 * The link at `pos`, or null.
 *
 * @param {import('@codemirror/state').EditorState} state A state with the `latex()` extension.
 * @param {number} pos
 * @returns {import('../links').Link|null}
 */
export const linkAt = (state, pos) => {
  const line = state.doc.lineAt(pos)
  const structure = state.field(latexStructure, false)
  if (!structure) throw new Error('LaTeX links need the latex() extension in the editor state')
  if (structure.lines[line.number - 1].mode === 'verbatim') return null
  const at = pos - line.from
  for (const match of line.text.matchAll(COMMAND)) {
    const addressFrom = match.index + match[0].length
    const addressTo = groupEnd(line.text, addressFrom)
    if (addressTo < 0) continue
    let to = addressTo
    if (match[1] === 'href') {
      const textFrom = addressTo + /^\s*/.exec(line.text.slice(addressTo))[0].length
      const textTo = line.text[textFrom] === '{' ? groupEnd(line.text, textFrom) : -1
      if (textTo < 0) continue
      to = textTo
    }
    if (match.index <= at && at <= to) {
      const href = line.text.slice(addressFrom + 1, addressTo - 1).trim().replace(/\\([#%&_$~])/g, '$1')
      return href ? { from: line.from + match.index, to: line.from + to, href } : null
    }
  }
  return null
}

/** Cmd/Ctrl+click on `\url` or `\href` follows it. */
export const latexLinks = openLinks(linkAt)
