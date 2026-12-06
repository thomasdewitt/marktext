// The headings of a .tex file, for the sidebar and for the heading styles.
//
// A heading is a \part, \chapter, \section, \subsection or \subsubsection
// (starred or not), or copernicus.cls's \introduction and \conclusions, on a
// line of prose: not in the preamble, an environment or a comment.
//
// Levels are relative to the document: the shallowest kind of heading it
// uses is level 1. A paper's \section is level 1, and so is a thesis
// chapter's \chapter, with its \section at level 2. The editor styles a
// heading of level N as mt-hN (mt-h4 for anything deeper).

import { HEADING_DEPTH, firstState, hasPreamble, scanLine } from './scan'

const OUTLINE_DEPTH = HEADING_DEPTH.subsubsection
const HEADING_COMMAND = /\\(?:part|chapter|(?:sub){0,2}section|introduction|conclusions)(?![A-Za-z])/
// When a document has no headings, a \section is what level 1 would be.
export const DEFAULT_TOP_DEPTH = HEADING_DEPTH.section

/** The headings on one line that starts in `start`: [{ from, to, heading, title? }]. */
export const lineHeadings = (text, start) => {
  if (start.mode !== 'prose' || !HEADING_COMMAND.test(text)) return []
  const tokens = []
  scanLine(text, start, tokens)
  return tokens.filter((token) => token.heading !== undefined && token.heading <= OUTLINE_DEPTH)
}

/** The depth of the shallowest heading, given each line's starting state. */
export const topDepth = (lines, states) => {
  let top = Infinity
  let n = 0
  for (const text of lines) {
    for (const token of lineHeadings(text, states[n])) top = Math.min(top, token.heading)
    n++
  }
  return top === Infinity ? DEFAULT_TOP_DEPTH : top
}

/** A heading's title as plain text: commands unwrapped, braces and line breaks dropped. */
const cleanTitle = (raw) =>
  raw
    .replace(/\\(?:label|footnote|index)\{[^}]*\}/g, '')
    .replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])?\{/g, '')
    .replace(/\\\\|~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The outline of a .tex file.
 *
 * @param {string} text
 * @returns {Array<{level: number, title: string, line: number}>} `line` is 1-based.
 */
export const outline = (text) => {
  const lines = text.split(/\r\n?|\n/)
  const found = []
  let state = firstState(hasPreamble(text))
  lines.forEach((lineText, index) => {
    for (const token of lineHeadings(lineText, state)) {
      found.push({ depth: token.heading, title: token.title ?? cleanTitle(lineText.slice(token.from, token.to)), line: index + 1 })
    }
    state = scanLine(lineText, state)
  })
  const top = Math.min(...found.map((heading) => heading.depth))
  return found.map(({ depth, title, line }) => ({ level: depth - top + 1, title, line }))
}
