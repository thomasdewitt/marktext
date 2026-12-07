// The Format and Paragraph menus for Markdown: commands that edit the source
// as Muya did, writing what Muya's export writes (**, *, ~~, `, $, and the
// HTML tags <u>, <mark>, <sup>, <sub> for what Markdown has no syntax for).
//
// Each command takes { state, dispatch } (an EditorView will do) and returns
// whether it changed anything.
//
// An inline format toggles: on text that has it, it is removed; on text that
// does not, it is added (and the same format inside the selection is removed
// first, so it is not doubled). With nothing selected it acts on the word at
// the caret, or, between words, inserts the pair with the caret inside.
//
// A paragraph command acts on the block at the caret (the blocks the
// selection touches, for lists and quotes): headings, lists, quotes, code
// fences and math blocks are toggled; a table, a rule or front matter is
// inserted.

import { EditorSelection } from '@codemirror/state'
import { tagPairs } from './decorations'
import { itemColumns, itemNumber, markerAt, prefixLength, treeOf } from './lists'

// ---------------------------------------------------------------------------
// Inline formats

// Blocks whose content is inline text that formats apply to.
const INLINE_CONTAINERS = new Set([
  'Paragraph',
  'Task',
  'TableCell',
  'ATXHeading1',
  'ATXHeading2',
  'ATXHeading3',
  'ATXHeading4',
  'ATXHeading5',
  'ATXHeading6',
  'SetextHeading1',
  'SetextHeading2'
])

// Blocks that are code, math or raw text: no format applies inside them.
export const RAW_BLOCKS = new Set([
  'FencedCode',
  'CodeBlock',
  'DisplayMath',
  'FrontMatter',
  'HTMLBlock',
  'CommentBlock',
  'ProcessingInstructionBlock',
  'LinkReference'
])

// Each format: what it writes around text, and the syntax-tree node or the
// HTML tag that has it (^x^ and ~x~ count as super- and subscript too).
const FORMATS = {
  strong: { open: '**', close: '**', node: 'StrongEmphasis' },
  emphasis: { open: '*', close: '*', node: 'Emphasis' },
  underline: { open: '<u>', close: '</u>', tag: 'u' },
  inlineCode: { open: '`', close: '`', node: 'InlineCode' },
  inlineMath: { open: '$', close: '$', node: 'InlineMath' },
  strikethrough: { open: '~~', close: '~~', node: 'Strikethrough' },
  highlight: { open: '<mark>', close: '</mark>', tag: 'mark' },
  superscript: { open: '<sup>', close: '</sup>', node: 'Superscript', tag: 'sup' },
  subscript: { open: '<sub>', close: '</sub>', node: 'Subscript', tag: 'sub' },
  // A link's text is its content; the `](url)` after it goes with the closing bracket.
  link: { open: '[', close: ']()', node: 'Link', caretInURL: true },
  image: { open: '![', close: ']()', node: 'Image', caretInURL: true }
}

// What Clear Format removes: every format but images, whose markup is not formatting.
const CLEARED = Object.keys(FORMATS).filter((name) => name !== 'image')

const BLOCKED = Symbol('no formats here')

/**
 * The block of inline text holding [from, to], BLOCKED inside code or math,
 * or null when the range is in no such block (a blank line, or across blocks).
 */
const inlineContainer = (tree, from, to) => {
  for (let node = tree.resolveInner(from, 1); node; node = node.parent) {
    if (RAW_BLOCKS.has(node.name)) return BLOCKED
    if (INLINE_CONTAINERS.has(node.name)) return node.from <= from && to <= node.to ? node : null
  }
  for (let node = tree.resolveInner(from, -1); node; node = node.parent) {
    if (RAW_BLOCKS.has(node.name)) return BLOCKED
    if (INLINE_CONTAINERS.has(node.name)) return node.from <= from && to <= node.to ? node : null
  }
  return null
}

/**
 * Every stretch of a block that has a format: [{ from, to, contentFrom, contentTo }],
 * the format's markup being [from, contentFrom) and [contentTo, to); a link's
 * or an image's also has its syntax node, `node`.
 */
const formatSpans = (state, block, format) => {
  const spans = []
  const visit = (parent) => {
    if (format.tag) {
      for (const pair of tagPairs(state, parent)) {
        if (pair.name !== format.tag) continue
        spans.push({ from: pair.open.from, to: pair.close.to, contentFrom: pair.open.to, contentTo: pair.close.from })
      }
    }
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.name === format.node) {
        if (node.name === 'Link' || node.name === 'Image') {
          const marks = node.getChildren('LinkMark')
          spans.push({ from: node.from, to: node.to, contentFrom: marks[0].to, contentTo: marks.length > 1 ? marks[1].from : node.to, node: node.node })
        } else {
          spans.push({ from: node.from, to: node.to, contentFrom: node.firstChild.to, contentTo: node.lastChild.from })
        }
      }
      if (node.firstChild) visit(node)
    }
  }
  visit(block)
  return spans
}

/** Whether a span has the format at [from, to]: around the selection, or around the caret. */
const covers = (span, from, to) =>
  from === to ? (span.from < from && from < span.to) || (span.contentFrom <= from && from <= span.contentTo) : span.from <= from && to <= span.to

/** The changes that remove spans' markup, each piece once. */
const unwrapChanges = (spans) => {
  const seen = new Set()
  const changes = []
  for (const span of spans) {
    for (const [from, to] of [[span.from, span.contentFrom], [span.contentTo, span.to]]) {
      if (to > from && !seen.has(from)) {
        seen.add(from)
        changes.push({ from, to })
      }
    }
  }
  return changes
}

/**
 * The formats a caret is in, innermost first: [{ from, to, contentFrom, contentTo, whole }],
 * the caret in each one's text or its marks, or at one of its ends. `whole`
 * marks an image, whose text is its description and is not split.
 */
export const formatsAround = (state, pos) => {
  const block = inlineContainer(treeOf(state), pos, pos)
  if (!block || block === BLOCKED) return []
  return [...CLEARED, 'image']
    .flatMap((name) => formatSpans(state, block, FORMATS[name]).map((span) => ({ ...span, whole: name === 'image' })))
    .filter((span) => span.from <= pos && pos <= span.to)
    .sort((a, b) => b.from - a.from || a.to - b.to)
}

/** A changeByRange answer: the changes, and the range mapped through them. */
const answer = (state, changes, anchor, head) => {
  const set = state.changes(changes)
  return {
    changes: set,
    range: anchor === head ? EditorSelection.cursor(set.mapPos(head, 1)) : EditorSelection.range(set.mapPos(anchor, 1), set.mapPos(head, -1))
  }
}

/** Where the inline text of a block starts and ends: after a heading's #s or a task's box. */
const inlineText = (state, block) => {
  if (headingLevel(block)) return textRange(state, block)
  const box = block.name === 'Task' ? block.getChild('TaskMarker') : null
  return { from: box ? box.to : block.from, to: block.to }
}

/**
 * The blocks of inline text that [from, to] crosses, each with the part of its
 * text inside the range, spaces at the ends left out: [{ block, from, to }].
 * Code and math are passed over.
 */
const partsAcross = (state, tree, from, to) => {
  const parts = []
  tree.iterate({
    from,
    to,
    enter: (cursor) => {
      if (RAW_BLOCKS.has(cursor.name)) return false
      if (!INLINE_CONTAINERS.has(cursor.name)) return undefined
      // The walk's cursor moves on; its node stays put.
      const block = cursor.node
      const text = inlineText(state, block)
      let partFrom = Math.max(from, text.from)
      let partTo = Math.min(to, text.to)
      const slice = state.sliceDoc(partFrom, partTo)
      partFrom += slice.length - slice.trimStart().length
      partTo -= slice.length - slice.trimEnd().length
      if (partTo > partFrom) parts.push({ block, from: partFrom, to: partTo })
      return false
    }
  })
  return parts
}

/**
 * Toggle a format over a selection across blocks, as Muya did: off when every
 * block's part has it, otherwise on around each part. Null when the selection
 * holds no inline text, and for links and images, which belong to one block.
 */
const toggleAcross = (state, tree, range, format) => {
  if (format.caretInURL) return null
  const parts = partsAcross(state, tree, range.from, range.to)
  if (parts.length === 0) return null
  const spans = parts.map((part) => formatSpans(state, part.block, format))
  const covering = parts.map((part, k) => spans[k].find((span) => covers(span, part.from, part.to)))
  const changes = []
  if (covering.every(Boolean)) {
    changes.push(...unwrapChanges(covering))
  } else {
    parts.forEach((part, k) => {
      const inside = spans[k].filter((span) => span.from < part.to && span.to > part.from)
      const wrapFrom = Math.min(part.from, ...inside.map((span) => span.from))
      const wrapTo = Math.max(part.to, ...inside.map((span) => span.to))
      changes.push({ from: wrapFrom, insert: format.open }, ...unwrapChanges(inside), { from: wrapTo, insert: format.close })
    })
  }
  const set = state.changes(changes)
  // The selection keeps its direction, inside the first and last markers.
  const from = set.mapPos(parts[0].from, 1)
  const to = set.mapPos(parts[parts.length - 1].to, -1)
  return { changes: set, range: range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from) }
}

/**
 * Where a link's target is written, which the caret goes to: the URL of
 * [text](url), the label of [text][label], between the empty brackets of
 * [text]() and [text][], and the text of [text], which is its own label.
 */
const linkTarget = (link) => {
  const url = link.getChild('URL')
  if (url) return { from: url.from, to: url.to }
  const label = link.getChild('LinkLabel')
  if (label) return { from: label.from + 1, to: label.to - 1 }
  const marks = link.getChildren('LinkMark')
  if (marks.length > 2) return { from: marks[2].to, to: marks[2].to }
  return { from: marks[0].to, to: marks[1].from }
}

/** Toggle a format over one selection range; null when it does not apply there. */
const toggleRange = (state, tree, range, format) => {
  let { from, to } = range
  // Formats go around text, not around the spaces next to it (`**a **` is not bold).
  if (to > from) {
    const text = state.sliceDoc(from, to)
    from += text.length - text.trimStart().length
    to -= text.length - text.trimEnd().length
    if (to <= from) from = to = range.head
  }
  const block = inlineContainer(tree, from, to)
  if (block === BLOCKED) return null
  if (block === null && from !== to) return toggleAcross(state, tree, range, format)
  const spans = block ? formatSpans(state, block, format) : []

  const around = spans.find((span) => covers(span, from, to))
  // Link with the caret in a link selects its target, which the editor shows
  // only while the caret is there (decorations.js); with the target selected,
  // Link again takes the link away.
  if (around && from === to && format.node === 'Link') {
    const where = linkTarget(around.node)
    return { range: EditorSelection.range(where.from, where.to) }
  }
  if (around) {
    const changes = unwrapChanges([around])
    return from === to ? answer(state, changes, from, from) : answer(state, changes, from, to)
  }

  if (from === to) {
    const word = block ? state.wordAt(from) : null
    if (!word) {
      const caret = from + format.open.length
      return { changes: { from, insert: format.open + format.close }, range: EditorSelection.cursor(caret) }
    }
    from = word.from
    to = word.to
    if (!format.caretInURL) {
      const caret = range.head + format.open.length
      return { changes: [{ from, insert: format.open }, { from: to, insert: format.close }], range: EditorSelection.cursor(caret) }
    }
  }

  // Take in the same format where it overlaps the selection, and drop its markup.
  const inside = spans.filter((span) => span.from < to && span.to > from)
  const wrapFrom = Math.min(from, ...inside.map((span) => span.from))
  const wrapTo = Math.max(to, ...inside.map((span) => span.to))
  const changes = [{ from: wrapFrom, insert: format.open }, ...unwrapChanges(inside), { from: wrapTo, insert: format.close }]
  const set = state.changes(changes)
  if (format.caretInURL) {
    // [text](|): the caret waits for the URL.
    return { changes: set, range: EditorSelection.cursor(set.mapPos(wrapTo, 1) - 1) }
  }
  return { changes: set, range: EditorSelection.range(set.mapPos(wrapFrom, 1), set.mapPos(wrapTo, -1)) }
}

const toggleFormat = (format) => ({ state, dispatch }) => {
  const tree = treeOf(state)
  let applied = false
  const result = state.changeByRange((range) => {
    const done = toggleRange(state, tree, range, format)
    if (!done) return { range }
    applied = true
    return done
  })
  if (!applied) return false
  dispatch(state.update(result, { userEvent: 'input.format', scrollIntoView: true }))
  return true
}

/** Remove every format (but images) from the selection, or from around the caret. */
const clearFormat = ({ state, dispatch }) => {
  const tree = treeOf(state)
  let applied = false
  const result = state.changeByRange((range) => {
    const block = inlineContainer(tree, range.from, range.to)
    if (block === BLOCKED) return { range }
    // Across blocks, each block the selection reaches into.
    const blocks = block ? [block] : range.empty ? [] : partsAcross(state, tree, range.from, range.to).map((part) => part.block)
    const touched = (span) => (range.empty ? covers(span, range.from, range.to) : span.from < range.to && span.to > range.from)
    const spans = blocks.flatMap((inner) => CLEARED.flatMap((name) => formatSpans(state, inner, FORMATS[name]))).filter(touched)
    if (spans.length === 0) return { range }
    applied = true
    return answer(state, unwrapChanges(spans), range.anchor, range.head)
  })
  if (!applied) return false
  dispatch(state.update(result, { userEvent: 'delete.format', scrollIntoView: true }))
  return true
}

/**
 * The formats on at the main selection, for the menus' check marks:
 * names from `commands` (strong, emphasis, link, ...).
 *
 * @param {import('@codemirror/state').EditorState} state
 * @returns {string[]}
 */
export const activeFormats = (state) => {
  const { from, to } = state.selection.main
  const block = inlineContainer(treeOf(state), from, to)
  if (!block || block === BLOCKED) return []
  return Object.keys(FORMATS).filter((name) => formatSpans(state, block, FORMATS[name]).some((span) => covers(span, from, to)))
}

// ---------------------------------------------------------------------------
// Blocks

// Blocks that hold no other blocks.
const LEAF_BLOCKS = new Set([
  ...INLINE_CONTAINERS,
  ...RAW_BLOCKS,
  'Table',
  'HorizontalRule'
])
LEAF_BLOCKS.delete('TableCell')

// Blocks that hold blocks.
const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem', 'FootnoteDefinition'])

const isBlock = (node) => LEAF_BLOCKS.has(node.name) || CONTAINERS.has(node.name)

const headingLevel = (node) => {
  const found = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name)
  return found ? Number(found[1]) : null
}

/** The leaf block on the line holding `pos`, or null on a blank line. */
const leafAt = (state, tree, pos) => {
  const line = state.doc.lineAt(pos)
  for (const [at, side] of [[pos, 1], [pos, -1], [line.to, -1]]) {
    for (let node = tree.resolveInner(at, side); node; node = node.parent) {
      if (LEAF_BLOCKS.has(node.name)) {
        if (node.from <= line.to && node.to >= line.from) return node
        break
      }
    }
  }
  return null
}

/** The innermost node named one of `names` around the line at `pos` (its leaf block included). */
const enclosing = (state, tree, pos, names) => {
  for (let node = leafAt(state, tree, pos) ?? tree.resolveInner(pos, 1); node; node = node.parent) {
    if (names.includes(node.name)) return node
  }
  return null
}

const isBlankLine = (text) => /^[\s>]*$/.test(text)

/**
 * What the lines of a block start with before its text, for new lines written
 * inside the same containers: `> ` stays, a list marker becomes spaces.
 */
const continuation = (state, pos) => {
  const line = state.doc.lineAt(pos)
  return line.text.slice(0, pos - line.from).replace(/[^>\s]/g, ' ')
}

/**
 * The blocks the selection touches, side by side in one container: the leaf
 * block at the caret, or the children of the innermost container holding the
 * whole selection that the selection reaches into.
 */
const selectedBlocks = (state, tree, { from, to }) => {
  const first = leafAt(state, tree, from) ?? leafAt(state, tree, to)
  if (from === to || !first) return first ? [first] : []
  let container = first.parent
  while (container && !(CONTAINERS.has(container.name) && container.from <= from && to <= container.to)) container = container.parent
  if (!container) return [first]
  const blocks = []
  for (let node = container.firstChild; node; node = node.nextSibling) {
    if (isBlock(node) && node.from <= to && node.to >= from) blocks.push(node)
  }
  return blocks.length ? blocks : [first]
}

const apply = (state, dispatch, changes, userEvent, selection) => {
  const set = state.changes(changes)
  dispatch(state.update({ changes: set, selection: selection ? selection(set) : state.selection.map(set, 1), userEvent, scrollIntoView: true }))
  return true
}

/** The text of a heading or paragraph, without heading marks: [from, to). */
const textRange = (state, block) => {
  let from = block.from
  let to = block.to
  for (let mark = block.firstChild; mark; mark = mark.nextSibling) {
    if (mark.name !== 'HeaderMark') continue
    if (mark.from === block.from) {
      from = mark.to
      while (from < to && /[ \t]/.test(state.sliceDoc(from, from + 1))) from++
    } else if (block.name.startsWith('Setext')) {
      to = state.doc.lineAt(mark.from).from - 1
    } else {
      to = mark.from
      while (to > from && /[ \t]/.test(state.sliceDoc(to - 1, to))) to--
    }
  }
  return { from, to }
}

/** Changes that put the lines of [from, to) on one line, a space between each. */
const joinLines = (state, from, to) => {
  const changes = []
  for (let line = state.doc.lineAt(from); line.to < to;) {
    const next = state.doc.line(line.number + 1)
    const prefix = /^[ \t>]*/.exec(next.text)[0].length
    changes.push({ from: line.to, to: next.from + prefix, insert: ' ' })
    line = next
  }
  return changes
}

/** Make the block at the caret a heading of `level` (0 for a paragraph), as Muya's Paragraph menu does. */
const setHeading = (chooseLevel) => ({ state, dispatch }) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const block = leafAt(state, tree, head)
  if (!block) {
    // A blank line becomes an empty heading.
    const level = chooseLevel(0)
    if (level === 0) return false
    return apply(state, dispatch, { from: state.doc.lineAt(head).to, insert: '#'.repeat(level) + ' ' }, 'input.heading')
  }
  const current = block.name === 'Paragraph' ? 0 : headingLevel(block)
  if (current === null) return false
  const level = chooseLevel(current)
  if (level === current) return false
  const text = textRange(state, block)
  const changes = []
  if (level > 0) {
    changes.push({ from: block.from, to: text.from, insert: '#'.repeat(level) + ' ' })
    if (current === 0 || block.name.startsWith('Setext')) changes.push(...joinLines(state, text.from, text.to))
  } else {
    changes.push({ from: block.from, to: text.from })
  }
  if (text.to < block.to) changes.push({ from: text.to, to: block.to })
  return apply(state, dispatch, changes, 'input.heading')
}

// --- Lists

const MARKERS = { bullet: '-', ordered: null, task: '- [ ]' }

const listKind = (list) => {
  if (list.name === 'OrderedList') return 'ordered'
  return list.getChildren('ListItem').every((item) => item.getChild('Task')) ? 'task' : 'bullet'
}

const markerText = (kind, k, start) => (kind === 'ordered' ? `${start + k}.` : MARKERS[kind])

/** Where an item's text starts, after its marker, the spaces and any task box. */
const itemTextStart = (state, item) => {
  const line = state.doc.lineAt(item.from)
  let at = line.from + itemColumns(state, item).text
  const task = item.getChild('Task')
  const box = task && task.getChild('TaskMarker')
  if (box && box.from === Math.min(at, line.to)) {
    at = box.to
    while (at < line.to && state.sliceDoc(at, at + 1) === ' ') at++
  }
  return Math.min(at, line.to)
}

/**
 * Changes that move the lines after an item's first one by `width` columns
 * (right when positive, left over spaces only), keeping them inside the item.
 */
const shiftContinuation = (state, item, width) => {
  const first = state.doc.lineAt(item.from)
  const prefix = first.text.slice(0, markerAt(item) - first.from)
  const last = state.doc.lineAt(item.to).number
  const changes = []
  for (let number = first.number + 1; number <= last; number++) {
    const line = state.doc.line(number)
    const at = prefixLength(prefix, line.text)
    if (line.text.slice(at).trim() === '') continue
    if (width > 0) {
      changes.push({ from: line.from + at, insert: ' '.repeat(width) })
    } else {
      const spaces = /^ */.exec(line.text.slice(at))[0].length
      const removed = Math.min(spaces, -width)
      if (removed > 0) changes.push({ from: line.from + at, to: line.from + at + removed })
    }
  }
  return changes
}

/** A list back to paragraphs: markers gone, items apart, what they held moved out. */
const unwrapList = (state, list) => {
  const changes = []
  list.getChildren('ListItem').forEach((item, k) => {
    const line = state.doc.lineAt(item.from)
    const textStart = itemTextStart(state, item)
    changes.push({ from: markerAt(item), to: textStart })
    const { marker, text } = itemColumns(state, item)
    changes.push(...shiftContinuation(state, item, -(text - marker)))
    // Items of a tight list would run together as one paragraph: a blank line between them.
    if (k > 0 && !isBlankLine(state.doc.line(line.number - 1).text)) {
      changes.push({ from: line.from, insert: continuation(state, markerAt(item)).trimEnd() + '\n' })
    }
  })
  return changes
}

/** A list's markers changed to another kind, the text under each item moved to stay in it. */
const convertList = (state, list, kind) => {
  const changes = []
  const items = list.getChildren('ListItem')
  const start = list.name === 'OrderedList' ? itemNumber(state, items[0]) : 1
  items.forEach((item, k) => {
    const mark = item.getChild('ListMark')
    const task = item.getChild('Task')
    const box = task && task.getChild('TaskMarker')
    const marker = markerText(kind, k, start)
    const ownMarker = kind === 'task' ? '-' : marker
    if (kind === 'task' && box) {
      changes.push({ from: mark.from, to: mark.to, insert: ownMarker })
    } else if (kind === 'task') {
      changes.push({ from: mark.from, to: mark.to, insert: ownMarker })
      changes.push({ from: itemTextStart(state, item), insert: '[ ] ' })
    } else if (box) {
      changes.push({ from: mark.from, to: mark.to, insert: ownMarker })
      let boxEnd = box.to
      while (state.sliceDoc(boxEnd, boxEnd + 1) === ' ') boxEnd++
      changes.push({ from: box.from, to: boxEnd })
    } else {
      changes.push({ from: mark.from, to: mark.to, insert: ownMarker })
    }
    changes.push(...shiftContinuation(state, item, ownMarker.length - (mark.to - mark.from)))
  })
  return changes
}

/** Blocks made into the items of a new list, one item each. */
const wrapInList = (state, blocks, kind) =>
  blocks.flatMap((block, k) => {
    const marker = markerText(kind, k, 1) + ' '
    const width = kind === 'task' ? 2 : marker.length
    const first = state.doc.lineAt(block.from)
    const prefix = first.text.slice(0, block.from - first.from)
    const changes = [{ from: block.from, insert: marker }]
    for (let number = first.number + 1; number <= state.doc.lineAt(block.to).number; number++) {
      const line = state.doc.line(number)
      const at = prefixLength(prefix, line.text)
      if (line.text.slice(at).trim() !== '') changes.push({ from: line.from + at, insert: ' '.repeat(width) })
    }
    return changes
  })

/** The list toggles: off for a list of this kind, converted from another kind, on for other blocks. */
const toggleList = (kind) => ({ state, dispatch }) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const list = enclosing(state, tree, head, ['BulletList', 'OrderedList'])
  if (list) {
    const changes = listKind(list) === kind ? unwrapList(state, list) : convertList(state, list, kind)
    return apply(state, dispatch, changes, 'input.list')
  }
  const blocks = selectedBlocks(state, tree, state.selection.main)
  if (blocks.length === 0) {
    // A blank line starts an empty item.
    return apply(state, dispatch, { from: state.doc.lineAt(head).to, insert: markerText(kind, 0, 1) + ' ' }, 'input.list')
  }
  return apply(state, dispatch, wrapInList(state, blocks, kind), 'input.list')
}

/**
 * Paragraph > Loose List Item: the list at the caret with a blank line
 * between its items when it has none, and without them when it has.
 */
const toggleLooseList = ({ state, dispatch }) => {
  const tree = treeOf(state)
  const list = enclosing(state, tree, state.selection.main.head, ['BulletList', 'OrderedList'])
  const items = list ? list.getChildren('ListItem') : []
  if (items.length < 2) return false
  const loose = isLoose(state, list)
  const changes = items.slice(1).map((next) => {
    const { from, to } = gapBefore(state, next)
    return loose ? { from, to } : { from, insert: '\n' + continuation(state, markerAt(next)).trimEnd() }
  })
  // A caret at the end of an item stays there, before the new blank line.
  return apply(state, dispatch, changes, loose ? 'delete.list' : 'input.list', (set) => state.selection.map(set, -1))
}

/**
 * The blank lines before an item, `>` lines in a quote counting as blank:
 * [from, to) from the end of the last line of text above to the end of the
 * line before the item's marker; empty when there are none.
 */
const gapBefore = (state, item) => {
  const marker = state.doc.lineAt(markerAt(item))
  let first = marker
  while (first.number > 1 && isBlankLine(state.doc.line(first.number - 1).text)) first = state.doc.line(first.number - 1)
  return { from: first.from - 1, to: marker.from - 1 }
}

/** Whether a list has a blank line between two of its items. */
const isLoose = (state, list) =>
  list
    .getChildren('ListItem')
    .slice(1)
    .some((item) => {
      const { from, to } = gapBefore(state, item)
      return to > from
    })

// What each leaf block is, by the Paragraph menu's commands.
const LEAF_KINDS = {
  Paragraph: 'paragraph',
  Task: 'paragraph',
  FencedCode: 'codeFence',
  CodeBlock: 'codeFence',
  DisplayMath: 'mathBlock',
  HTMLBlock: 'htmlBlock',
  CommentBlock: 'htmlBlock',
  Table: 'table',
  HorizontalRule: 'horizontalRule',
  FrontMatter: 'frontMatter'
}

/**
 * What the caret is in, by the Paragraph menu's commands (for the menu's
 * ticks): its block (heading1…6, paragraph, codeFence, …), the innermost list
 * around it (bulletList, orderedList or taskList, and looseListItem when the
 * list is loose), and quote when a quote holds it.
 */
export const activeParagraphs = (state) => {
  const tree = treeOf(state)
  const { head } = state.selection.main
  const names = []
  const leaf = leafAt(state, tree, head)
  if (leaf) {
    const level = headingLevel(leaf)
    const kind = level ? `heading${level}` : LEAF_KINDS[leaf.name]
    if (kind) names.push(kind)
  }
  const list = enclosing(state, tree, head, ['BulletList', 'OrderedList'])
  if (list) {
    names.push(`${listKind(list)}List`)
    if (isLoose(state, list)) names.push('looseListItem')
  }
  if (enclosing(state, tree, head, ['Blockquote'])) names.push('quote')
  return names
}

// --- Quotes

/**
 * The quote's own `>` on each of its lines: on a line inside quotes within
 * quotes, the quote at depth d owns the d-th `>`. Lazy lines, which carry
 * fewer, have none of it.
 */
const ownQuoteMarks = (state, tree, quote) => {
  let depth = 0
  for (let node = quote; node; node = node.parent) if (node.name === 'Blockquote') depth++
  const byLine = new Map()
  tree.iterate({
    from: state.doc.lineAt(quote.from).from,
    to: quote.to,
    enter(node) {
      if (node.name !== 'QuoteMark') return
      const line = state.doc.lineAt(node.from).number
      if (!byLine.has(line)) byLine.set(line, [])
      byLine.get(line).push(node.from)
    }
  })
  const marks = []
  for (const onLine of byLine.values()) {
    onLine.sort((a, b) => a - b)
    if (onLine.length >= depth) marks.push(onLine[depth - 1])
  }
  return marks
}

const toggleQuote = ({ state, dispatch }) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const quote = enclosing(state, tree, head, ['Blockquote'])
  if (quote) {
    // This quote's `>` goes from each of its lines, with the space after it.
    const changes = ownQuoteMarks(state, tree, quote).map((at) => ({
      from: at,
      to: state.sliceDoc(at + 1, at + 2) === ' ' ? at + 2 : at + 1
    }))
    return apply(state, dispatch, changes, 'delete.quote')
  }
  const blocks = selectedBlocks(state, tree, state.selection.main)
  if (blocks.length === 0) return apply(state, dispatch, { from: state.doc.lineAt(head).to, insert: '> ' }, 'input.quote')
  const first = state.doc.lineAt(blocks[0].from)
  const prefix = first.text.slice(0, blocks[0].from - first.from)
  const changes = []
  for (let number = first.number; number <= state.doc.lineAt(blocks[blocks.length - 1].to).number; number++) {
    const line = state.doc.line(number)
    const at = number === first.number ? prefix.length : prefixLength(prefix, line.text)
    changes.push({ from: line.from + at, insert: line.text.slice(at).trim() === '' ? '>' : '> ' })
  }
  return apply(state, dispatch, changes, 'input.quote')
}

// --- Fenced blocks: code and display math

/**
 * Toggle a fenced block: inside one, its fence lines go and its lines are
 * left as text; elsewhere, fences go around the selected blocks (or, on a
 * blank line, an empty block opens with the caret inside).
 */
const toggleFence = (name, fence) => ({ state, dispatch }) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const block = enclosing(state, tree, head, [name])
  if (block) {
    const marks = block.getChildren(name === 'FencedCode' ? 'CodeMark' : 'DisplayMathMark')
    const changes = []
    // A fence alone on its line (after any `>`) goes with its line; one after
    // a list marker goes, leaving the marker.
    const alone = (at) => isBlankLine(state.sliceDoc(state.doc.lineAt(at).from, at))
    const opening = state.doc.lineAt(block.from)
    if (alone(block.from) && opening.number < state.doc.lines) changes.push({ from: opening.from, to: opening.to + 1 })
    else changes.push({ from: block.from, to: opening.to })
    if (marks.length > 1) {
      const closing = marks[marks.length - 1]
      const line = state.doc.lineAt(closing.from)
      if (alone(closing.from)) changes.push({ from: line.from - 1, to: line.to })
      else changes.push({ from: closing.from, to: closing.to })
    }
    return apply(state, dispatch, changes, 'delete.fence')
  }
  const blocks = selectedBlocks(state, tree, state.selection.main)
  if (blocks.length === 0) {
    // On a blank line: an empty block, the caret inside.
    const line = state.doc.lineAt(head)
    const prefix = continuation(state, line.to)
    return apply(state, dispatch, { from: line.to, insert: `${fence}\n${prefix}\n${prefix}${fence}` }, 'input.fence', () =>
      EditorSelection.cursor(line.to + fence.length + 1 + prefix.length))
  }
  const from = blocks[0].from
  const to = blocks[blocks.length - 1].to
  const prefix = continuation(state, from)
  return apply(state, dispatch, [
    { from, insert: `${fence}\n${prefix}` },
    { from: to, insert: `\n${prefix}${fence}` }
  ], 'input.fence')
}

// --- HTML

const OPENING_TAG = /^<([A-Za-z][A-Za-z0-9-]*)(?:\s[^>]*)?>[ \t]*/
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/**
 * Paragraph > HTML Block, as Muya made one: the paragraph at the caret between
 * `<div>` and `</div>` lines; one that starts with an opening tag it does not
 * close, between that tag and its closing tag; on a blank line, an empty
 * `<div>` with the caret inside. The caret goes to the end of the first line
 * inside. A paragraph that is already a whole element is left alone.
 */
const insertHtmlBlock = ({ state, dispatch }) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const block = leafAt(state, tree, head)
  if (!block) {
    const line = state.doc.lineAt(head)
    const prefix = continuation(state, line.to)
    return apply(state, dispatch, { from: line.to, insert: `<div>\n${prefix}\n${prefix}</div>` }, 'input.html', () =>
      EditorSelection.cursor(line.to + '<div>\n'.length + prefix.length))
  }
  if (block.name !== 'Paragraph') return false
  const prefix = continuation(state, block.from)
  const text = state.sliceDoc(block.from, block.to)
  const tag = OPENING_TAG.exec(text)
  let changes
  if (tag) {
    const name = tag[1].toLowerCase()
    if (VOID_TAGS.has(name) || new RegExp(`</${name}\\s*>`, 'i').test(text)) return false
    const tagEnd = block.from + tag[0].trimEnd().length
    changes = [
      { from: tagEnd, to: block.from + tag[0].length, insert: `\n${prefix}` },
      { from: block.to, insert: `\n${prefix}</${tag[1]}>` }
    ]
  } else {
    changes = [
      { from: block.from, insert: `<div>\n${prefix}` },
      { from: block.to, insert: `\n${prefix}</div>` }
    ]
  }
  return apply(state, dispatch, changes, 'input.html', (set) => {
    // The end of the line after the opening tag's.
    const opening = set.mapPos(block.from, -1)
    const doc = set.apply(state.doc)
    return EditorSelection.cursor(doc.line(doc.lineAt(opening).number + 1).to)
  })
}

// --- Inserted blocks: table, rule, front matter

/**
 * Insert a block of lines below the block at the caret, or on the caret's
 * blank line, kept apart from the lines around it by blank lines; the caret
 * goes `caret` characters into its first line.
 */
const insertBlock = ({ state, dispatch }, lines, caret) => {
  const tree = treeOf(state)
  const head = state.selection.main.head
  const leaf = leafAt(state, tree, head)
  const line = state.doc.lineAt(leaf ? leaf.to : head)
  let prefix = continuation(state, leaf ? leaf.from : line.to)
  let lead // from the insertion point to the block's first character
  if (leaf) {
    lead = `\n${prefix.trimEnd()}\n${prefix}`
  } else {
    if (prefix.endsWith('>')) prefix += ' '
    const textAbove = line.number > 1 && !isBlankLine(state.doc.line(line.number - 1).text)
    lead = textAbove ? `\n${prefix}` : prefix.slice(line.text.length)
  }
  const below = line.number < state.doc.lines && !isBlankLine(state.doc.line(line.number + 1).text)
  const insert = lead + lines.join(`\n${prefix}`) + (below ? `\n${prefix.trimEnd()}` : '')
  return apply(state, dispatch, { from: line.to, insert }, 'input.insert', () => EditorSelection.cursor(line.to + lead.length + caret))
}

const TABLE = ['|  |  |', '| --- | --- |', '|  |  |']

const insertTable = (view) => insertBlock(view, TABLE, 2)

const insertRule = (view) => insertBlock(view, ['---'], 3)

/** Front matter at the top of the file, unless it has some. The caret goes inside. */
const insertFrontMatter = ({ state, dispatch }) => {
  const first = treeOf(state).topNode.firstChild
  if (first && first.name === 'FrontMatter') return false
  return apply(state, dispatch, { from: 0, insert: '---\n\n---\n' }, 'input.insert', () => EditorSelection.cursor(4))
}

/**
 * The menu commands. Each takes { state, dispatch } (an EditorView) and
 * returns whether it changed the document.
 */
export const commands = {
  strong: toggleFormat(FORMATS.strong),
  emphasis: toggleFormat(FORMATS.emphasis),
  underline: toggleFormat(FORMATS.underline),
  inlineCode: toggleFormat(FORMATS.inlineCode),
  inlineMath: toggleFormat(FORMATS.inlineMath),
  strikethrough: toggleFormat(FORMATS.strikethrough),
  highlight: toggleFormat(FORMATS.highlight),
  superscript: toggleFormat(FORMATS.superscript),
  subscript: toggleFormat(FORMATS.subscript),
  link: toggleFormat(FORMATS.link),
  image: toggleFormat(FORMATS.image),
  clearFormat,

  heading1: setHeading(() => 1),
  heading2: setHeading(() => 2),
  heading3: setHeading(() => 3),
  heading4: setHeading(() => 4),
  heading5: setHeading(() => 5),
  heading6: setHeading(() => 6),
  // As in Muya: promoting a paragraph makes it a level 6 heading, and
  // demoting a level 6 heading makes it a paragraph.
  promoteHeading: setHeading((level) => (level === 0 ? 6 : Math.max(1, level - 1))),
  demoteHeading: setHeading((level) => (level === 0 ? 0 : level === 6 ? 0 : level + 1)),
  paragraph: setHeading(() => 0),

  bulletList: toggleList('bullet'),
  orderedList: toggleList('ordered'),
  taskList: toggleList('task'),
  looseListItem: toggleLooseList,
  quote: toggleQuote,
  codeFence: toggleFence('FencedCode', '```'),
  mathBlock: toggleFence('DisplayMath', '$$'),
  htmlBlock: insertHtmlBlock,
  table: insertTable,
  horizontalRule: insertRule,
  frontMatter: insertFrontMatter
}
