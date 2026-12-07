// Tab and Shift-Tab in a list: indent the item under the one before it, or
// outdent it to its parent's level, with everything inside it; then renumber
// the ordered lists the move changed.
//
// Markdown nests an item by where its marker starts: under the previous item,
// it must start where that item's text starts. So Tab moves every line of the
// item right by the distance from its marker to the previous item's text, and
// Shift-Tab moves it left to its parent item's marker.
//
// Both are commands: they take { state, dispatch } (an EditorView will do)
// and return whether they applied. In a list they always return true, even
// when the item cannot move (the first item of a list has nothing to go
// under), so that Tab does not fall through to inserting an indent.

import { EditorSelection } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'

const PARSE_BUDGET_MS = 200

export const treeOf = (state) => ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) ?? syntaxTree(state)

/**
 * The list item the line holding `pos` belongs to: the one it starts, or the
 * innermost one it continues. Null outside lists.
 */
export const listItemAt = (state, tree, pos) => {
  const line = state.doc.lineAt(pos)
  const text = line.from + /^[ \t>]*/.exec(line.text)[0].length
  for (let node = tree.resolveInner(text, 1); node; node = node.parent) {
    if (node.name === 'ListItem') return node
  }
  return null
}

/**
 * Where an item's marker is. (An item indented a few spaces starts at the
 * start of its line, before the marker.)
 */
export const markerAt = (item) => item.getChild('ListMark').from

/** The list item whose marker is at `pos`, or null. */
const listItemWithMarker = (tree, pos) => {
  for (let node = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === 'ListItem' && markerAt(node) === pos) return node
  }
  return null
}

const previousItem = (item) => {
  for (let node = item.prevSibling; node; node = node.prevSibling) {
    if (node.name === 'ListItem') return node
  }
  return null
}

const parentItem = (item) => {
  const list = item.parent
  return list && list.parent && list.parent.name === 'ListItem' ? list.parent : null
}

/** An item's column (offset in its line) of the marker, and of its text. */
export const itemColumns = (state, item) => {
  const line = state.doc.lineAt(item.from)
  const mark = item.getChild('ListMark')
  const marker = mark.from - line.from
  const afterMark = mark.to - line.from
  const spaces = /^[ \t]*/.exec(line.text.slice(afterMark))[0].length
  // With no text on the line, or with more than four spaces after the marker
  // (an indented code block), the text starts one space after the marker.
  const blank = afterMark + spaces === line.text.length
  const text = blank || spaces > 4 || spaces === 0 ? afterMark + 1 : afterMark + spaces
  return { marker, text }
}

/**
 * How much of a line's start belongs to the containers around a block whose
 * first line starts with `prefix`: a `>` matches a `>`, anything else
 * (spaces, an outer list's marker on the same line) matches a space or tab.
 */
export const prefixLength = (prefix, text) => {
  let k = 0
  while (k < prefix.length && k < text.length) {
    const wanted = prefix[k] === '>' ? '>' : null
    if (wanted ? text[k] !== wanted : text[k] !== ' ' && text[k] !== '\t') break
    k++
  }
  return k
}

/**
 * The changes that move every line of `item` right by `width` spaces (or
 * left, when `width` is negative, removing only spaces).
 *
 * @returns {Array<{from: number, to?: number, insert?: string}>|null} null when a line cannot move left.
 */
const shiftItem = (state, item, width, prefixColumn) => {
  const doc = state.doc
  const first = doc.lineAt(item.from)
  const prefix = first.text.slice(0, prefixColumn)
  const changes = []
  const last = doc.lineAt(item.to).number
  for (let number = first.number; number <= last; number++) {
    const line = doc.line(number)
    const at = number === first.number ? prefixColumn : prefixLength(prefix, line.text)
    if (number !== first.number && line.text.slice(at).trim() === '') continue
    if (width > 0) {
      changes.push({ from: line.from + at, insert: ' '.repeat(width) })
    } else {
      const spaces = /^ */.exec(line.text.slice(at))[0].length
      if (number === first.number && spaces < -width) return null
      const removed = Math.min(spaces, -width)
      if (removed > 0) changes.push({ from: line.from + at, to: line.from + at + removed })
    }
  }
  return changes
}

const ORDERED_MARKER = /^(\d+)[.)]$/

/** The marker number of an ordered list item. */
export const itemNumber = (state, item) => {
  const mark = item.getChild('ListMark')
  return Number(ORDERED_MARKER.exec(state.sliceDoc(mark.from, mark.to))[1])
}

/** Where the first item of every ordered list in the list holding `item` starts. */
const firstItems = (state, item) => {
  let top = item.parent
  for (let node = top; node; node = node.parent) if (node.name === 'BulletList' || node.name === 'OrderedList') top = node
  const firsts = []
  const cursor = top.cursor()
  do {
    if (cursor.name === 'OrderedList') {
      const first = cursor.node.getChild('ListItem')
      if (first) firsts.push(markerAt(first))
    }
  } while (cursor.next() && cursor.from < top.to)
  return firsts
}

/**
 * The changes that renumber the ordered lists a moved item has joined, left
 * or holds: the list it is in, the one around that, and its own lists. Each counts up by one from its first item's number, or from 1 when
 * its first item was not the first of a list before the move (an item that
 * starts a new nested list is 1.). A list whose other items all have the
 * same number (1. 1. 1.) keeps it, and the moved item takes it too.
 */
const renumber = (state, movedFrom, wereFirst) => {
  const tree = treeOf(state)
  const moved = listItemWithMarker(tree, movedFrom)
  if (!moved) return []
  const lists = []
  let levels = 0
  for (let node = moved.parent; node && levels < 2; node = node.parent) {
    if (node.name === 'BulletList' || node.name === 'OrderedList') levels++
    if (node.name === 'OrderedList') lists.push(node)
  }
  for (const list of moved.getChildren('OrderedList')) lists.push(list)
  const changes = []
  for (const list of lists) {
    const items = list.getChildren('ListItem')
    const numbers = items.map((item) => itemNumber(state, item))
    const others = numbers.filter((n, k) => markerAt(items[k]) !== movedFrom)
    const same = others.length >= 2 && others.every((n) => n === others[0])
    const start = wereFirst.has(markerAt(items[0])) ? numbers[0] : 1
    items.forEach((item, k) => {
      const wanted = same ? others[0] : start + k
      if (numbers[k] === wanted) return
      const mark = item.getChild('ListMark')
      changes.push({ from: mark.from, to: mark.to - 1, insert: String(wanted) })
    })
  }
  return changes
}

/** Apply a move of `item`, renumbering ordered lists, as one undoable edit. */
const move = ({ state, dispatch }, item, changes, userEvent) => {
  const moveSet = state.changes(changes)
  const wereFirst = new Set(firstItems(state, item).map((pos) => moveSet.mapPos(pos, 1)))
  const moved = state.update({ changes: moveSet }).state
  const all = moveSet.compose(moved.changes(renumber(moved, moveSet.mapPos(markerAt(item), 1), wereFirst)))
  dispatch(state.update({ changes: all, selection: state.selection.map(all, 1), userEvent, scrollIntoView: true }))
}

/** Tab in a list: the item at the caret goes under the item before it. */
export const indentListItem = (view) => {
  const { state } = view
  const item = listItemAt(state, treeOf(state), state.selection.main.head)
  if (!item) return false
  const previous = previousItem(item)
  if (!previous) return true
  const width = itemColumns(state, previous).text - itemColumns(state, item).marker
  if (width <= 0) return true
  move(view, item, shiftItem(state, item, width, itemColumns(state, item).marker), 'input.indent')
  return true
}

/** Shift-Tab in a list: the item at the caret comes out to its parent item's level. */
export const outdentListItem = (view) => {
  const { state } = view
  const item = listItemAt(state, treeOf(state), state.selection.main.head)
  if (!item) return false
  const parent = parentItem(item)
  if (!parent) return true
  const target = itemColumns(state, parent).marker
  const width = itemColumns(state, item).marker - target
  if (width <= 0) return true
  const changes = shiftItem(state, item, -width, target)
  // An item that shares its line with its parent's marker (`- - a`) cannot move left.
  if (changes === null) return true
  move(view, item, changes, 'delete.dedent')
  return true
}

// An item with nothing after its marker (or its empty task box).
const EMPTY_ITEM = /^([ \t>]*)(?:[-+*]|\d+[.)])(?: \[[ xX]\])?[ \t]*$/

// lang-markdown's Enter. With nonTightLists off, Enter in an empty item takes
// away a level of markup instead of turning a tight list loose.
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

/**
 * Enter in a list or a quote: continue the list, task list or quote
 * (lang-markdown's command), and end a list on Enter in an empty item of it.
 * The empty item becomes an empty paragraph with blank lines around it, so
 * that what is typed there is a paragraph of its own rather than a line of the
 * item above, and the items after it (if any) a list of their own, numbered as
 * they were. (An empty item inside another item moves out a level instead, as
 * lang-markdown does.) False outside lists and quotes.
 */
export const continueList = (view) => {
  const { state } = view
  const { main } = state.selection
  const line = state.doc.lineAt(main.head)
  const empty = state.selection.ranges.length === 1 && main.empty && EMPTY_ITEM.exec(line.text)
  if (empty && main.head - line.from > empty[1].length) {
    const item = listItemAt(state, treeOf(state), main.head)
    if (item && !parentItem(item) && state.doc.lineAt(item.from).number === line.number) {
      const prefix = empty[1]
      const blank = prefix.trimEnd()
      const more = item.nextSibling && item.nextSibling.name === 'ListItem' ? `\n${blank}` : ''
      view.dispatch(state.update({
        changes: { from: line.from, to: line.to, insert: `${blank}\n${prefix}${more}` },
        selection: EditorSelection.cursor(line.from + blank.length + 1 + prefix.length),
        userEvent: 'input',
        scrollIntoView: true
      }))
      return true
    }
  }
  return continueMarkup(view)
}
