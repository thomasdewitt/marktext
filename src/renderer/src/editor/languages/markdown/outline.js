// The outline of a Markdown file: its headings, for the sidebar.
//
// As in Muya, only headings at the top level of the document count (not ones
// inside a quote or a list item), the level is the number of #s (or 1 and 2
// for a heading underlined with === or ---), and the title is the heading's
// text as written, markup included, without the #s around it.

import { markdownSyntax } from './syntax'

const LEVELS = {
  ATXHeading1: 1,
  ATXHeading2: 2,
  ATXHeading3: 3,
  ATXHeading4: 4,
  ATXHeading5: 5,
  ATXHeading6: 6,
  SetextHeading1: 1,
  SetextHeading2: 2
}

/**
 * The outline of a .md file.
 *
 * @param {string} text
 * @returns {Array<{level: number, title: string, line: number}>} `line` is 1-based.
 */
export const outline = (text) => {
  const tree = markdownSyntax().parser.parse(text)
  const found = []
  let line = 1
  let counted = 0 // line breaks are counted up to here
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const level = LEVELS[node.name]
    if (!level) continue
    // The text between the heading's marks: after the opening #s and before
    // any closing ones, or above the === line.
    let from = node.from
    let to = node.to
    for (let mark = node.firstChild; mark; mark = mark.nextSibling) {
      if (mark.name !== 'HeaderMark') continue
      if (mark.from === node.from) from = mark.to
      else to = mark.from
    }
    for (let at = text.indexOf('\n', counted); at >= 0 && at < node.from; at = text.indexOf('\n', at + 1)) line++
    counted = node.from
    found.push({ level, title: text.slice(from, to).replace(/\s+/g, ' ').trim(), line })
  }
  return found
}
