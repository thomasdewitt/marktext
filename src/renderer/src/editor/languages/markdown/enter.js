// Enter and Shift+Enter, as Muya had them: Enter starts a new paragraph,
// Shift+Enter breaks the line inside the paragraph.
//
// In a list or a quote, Enter continues it (lists.js). In a paragraph or a #
// heading, and in HTML, which the editor edits as paragraphs of its source
// (as Muya did), it writes a blank line, so what follows is a paragraph of its own,
// in the export as on screen; in the middle of a heading the rest of the line
// becomes a heading of the same level. With nothing before the caret on its
// line (a blank line, or the start of a block's first line) it adds one line
// break, moving the text down, so blank lines do not pile up in threes. In
// code, math, tables and the other blocks of source, Enter is the editor's own.
//
// Shift+Enter is one line break, the new line starting inside the same quote
// and list item as the old one.

import { EditorSelection } from '@codemirror/state'
import { continueList, treeOf } from './lists'

const HEADINGS = new Set(['ATXHeading1', 'ATXHeading2', 'ATXHeading3', 'ATXHeading4', 'ATXHeading5', 'ATXHeading6'])

// Blocks whose lines are source: Enter there is the editor's newline.
const SOURCE = new Set([
  'FencedCode',
  'CodeBlock',
  'DisplayMath',
  'FrontMatter',
  'Table',
  'CommentBlock',
  'ProcessingInstructionBlock',
  'LinkReference',
  'SetextHeading1',
  'SetextHeading2',
  'HorizontalRule'
])

/** The paragraph, HTML or # heading holding `line`, 'source' in a block of source, or null on a blank line. */
const blockOfLine = (state, tree, line) => {
  const first = line.from + /^[ \t]*/.exec(line.text)[0].length
  for (let node = tree.resolveInner(first, 1); node; node = node.parent) {
    if (SOURCE.has(node.name)) return 'source'
    if (node.name === 'Paragraph' || node.name === 'HTMLBlock' || HEADINGS.has(node.name)) return node
  }
  return line.text.trim() === '' ? null : 'source'
}

/** Where a heading's text starts and ends, inside its # marks. */
const headingText = (state, heading) => {
  const marks = heading.getChildren('HeaderMark')
  let from = marks[0].to
  while (from < heading.to && /[ \t]/.test(state.sliceDoc(from, from + 1))) from++
  let to = marks.length > 1 ? marks[marks.length - 1].from : heading.to
  while (to > from && /[ \t]/.test(state.sliceDoc(to - 1, to))) to--
  return { from, to, marks: state.sliceDoc(marks[0].from, marks[0].to) }
}

/**
 * What Enter does to one range in a paragraph or heading: { changes, caret },
 * `caret` giving the new caret from the change set. Null where the rule does
 * not apply.
 */
const breakAt = (state, tree, range) => {
  const line = state.doc.lineAt(range.from)
  const block = blockOfLine(state, tree, line)
  if (block === 'source') return null
  const selected = { from: range.from, to: range.to }
  const heading = block && HEADINGS.has(block.name) ? headingText(state, block) : null
  // Nothing before the caret on its line (the # marks of a heading count as
  // nothing): one line break above, the text going down with the caret.
  if (state.sliceDoc(line.from, range.from).trim() === '' || (heading && range.from <= heading.from)) {
    return { changes: [selected, { from: line.from, insert: '\n' }], caret: (set) => set.mapPos(range.from, 1) }
  }
  if (heading && range.from >= heading.to) {
    // At the end of a heading's text: a paragraph below, the closing #s staying.
    const end = Math.max(line.to, range.to)
    return { changes: [selected, { from: end, insert: '\n\n' }], caret: (set) => set.mapPos(end, 1) }
  }
  if (heading) {
    // In its text: the rest becomes a heading of the same level.
    let from = range.from
    while (from > heading.from && /[ \t]/.test(state.sliceDoc(from - 1, from))) from--
    let to = range.to
    while (to < heading.to && /[ \t]/.test(state.sliceDoc(to, to + 1))) to++
    const insert = `\n\n${heading.marks} `
    return { changes: [{ from, to, insert }], caret: () => from + insert.length }
  }
  return { changes: [{ from: range.from, to: range.to, insert: '\n\n' }], caret: () => range.from + 2 }
}

/** Enter outside lists and quotes: a new paragraph (see the top of this file). */
const breakParagraph = ({ state, dispatch }) => {
  const tree = treeOf(state)
  const breaks = state.selection.ranges.map((range) => breakAt(state, tree, range))
  if (breaks.some((found) => found === null)) return false
  let k = 0
  const result = state.changeByRange((range) => {
    const { changes, caret } = breaks[k++]
    const set = state.changes(changes)
    return { changes: set, range: EditorSelection.cursor(caret(set)) }
  })
  dispatch(state.update(result, { userEvent: 'input', scrollIntoView: true }))
  return true
}

/** Enter (mixed mode): continue a list or quote, or start a new paragraph. */
export const insertNewline = (view) => continueList(view) || breakParagraph(view)

// What starts a line inside the same quote and list item: the `>`s, and a
// list marker turned into spaces.
const LINE_START = /^([ \t>]*)((?:[-+*]|\d{1,9}[.)])[ \t]+)?/

/** Shift+Enter: one line break, the new line inside the same quote and list item. */
export const insertSoftBreak = ({ state, dispatch }) => {
  const result = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.from)
    const [, quotes, marker = ''] = LINE_START.exec(line.text.slice(0, range.from - line.from))
    const insert = '\n' + quotes + ' '.repeat(marker.length)
    return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) }
  })
  dispatch(state.update(result, { userEvent: 'input', scrollIntoView: true }))
  return true
}
