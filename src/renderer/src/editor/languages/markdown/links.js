// What a Markdown link points to, for following it (../links.js):
//
//   [text](target "title")    the target; <target> without the brackets
//   [text][label] [text][] [text]   the target of the definition `[label]: target`,
//                             labels matched as CommonMark matches them
//   <https://x.org>  https://x.org  www.x.org   the address (www. gets http://)
//   <a@b.org>  a@b.org        mailto:a@b.org
//   [label]: target           the definition's own target
//   [text](#name)             the heading whose export id is `name`, in this document
//
// An image is not a link here, nor is anything inside code.

import { syntaxTree } from '@codemirror/language'
import { headingIds } from 'common/marked/headingIds'
import { openLinks } from '../links'

const HEADINGS = /^(?:ATXHeading[1-6]|SetextHeading[12])$/

/** A link label as CommonMark compares labels: case folded, inner whitespace one space. */
const labelKey = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase()

/** A link target as written: without the angle brackets that may enclose it. */
const target = (text) => (text.startsWith('<') && text.endsWith('>') ? text.slice(1, -1) : text)

// The blocks a definition can be inside of.
const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem', 'FootnoteDefinition'])

// The definitions of a parse, by label key: the decorations ask for every
// link on screen, so they are read once per tree.
const definitionsOf = new WeakMap()

/** The definitions `[label]: target` of the document, the first of a label counting. */
const definitions = (state) => {
  const tree = syntaxTree(state)
  if (!definitionsOf.has(tree)) {
    const found = new Map()
    tree.iterate({
      enter(node) {
        if (node.name !== 'LinkReference') return CONTAINERS.has(node.name)
        const labelNode = node.node.getChild('LinkLabel')
        const url = node.node.getChild('URL')
        const key = labelNode && labelKey(state.sliceDoc(labelNode.from + 1, labelNode.to - 1))
        if (url && key && !found.has(key)) found.set(key, target(state.sliceDoc(url.from, url.to)))
        return false
      }
    })
    definitionsOf.set(tree, found)
  }
  return definitionsOf.get(tree)
}

/** The target of the definition `[label]: target`, or null when the document has none. */
const definedTarget = (state, label) => definitions(state).get(labelKey(label)) ?? null

/** Each heading's text, without its marks, and the line it starts on. */
const headings = (state) => {
  const found = []
  syntaxTree(state).iterate({
    enter(node) {
      if (!HEADINGS.test(node.name)) return
      const marks = node.node.getChildren('HeaderMark')
      const setext = node.name.startsWith('Setext')
      const from = setext ? node.from : marks[0].to
      const to = setext ? marks[marks.length - 1].from : marks.length > 1 ? marks[marks.length - 1].from : node.to
      found.push({ text: state.sliceDoc(from, to).trim(), line: state.doc.lineAt(node.from).number })
      return false
    }
  })
  return found
}

/** The line of the heading whose export id is `id`, or null. */
const headingLine = (state, id) => {
  const all = headings(state)
  const index = headingIds(
    all.map((heading) => heading.text),
    state.doc.toString()
  ).indexOf(id)
  return index < 0 ? null : all[index].line
}

/** `#name` read as a browser reads a fragment: percent escapes decoded when they are well formed. */
const fragment = (href) => {
  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return href.slice(1)
  }
}

const EMAIL = /^[^\s/:@<>]+@[^\s/:@<>]+\.[^\s/:@<>]+$/

/** Where `href` leads: a heading of this document for `#name`, otherwise the target. */
const follow = (state, from, to, href) => {
  if (href.startsWith('#')) return { from, to, line: headingLine(state, fragment(href)) }
  if (/^www\./i.test(href)) return { from, to, href: `http://${href}` }
  if (EMAIL.test(href)) return { from, to, href: `mailto:${href}` }
  return { from, to, href }
}

/** Whether a `[…]…` link node has a destination of its own: `[text](…)`. */
const isInline = (state, link) =>
  link.getChild('URL') !== null || link.getChildren('LinkMark').some((mark) => state.sliceDoc(mark.from, mark.to) === '(')

/** The label of a reference link node: [text][label]; [text][] and [text] use the text. */
const referenceLabel = (state, link) => {
  const label = link.getChild('LinkLabel')
  const labelText = label ? state.sliceDoc(label.from + 1, label.to - 1) : ''
  const marks = link.getChildren('LinkMark')
  return labelText.trim() ? labelText : state.sliceDoc(marks[0].to, marks[1].from)
}

/** The target of a `[…]…` link node, or null when it has none. */
const linkTargetOf = (state, link) => {
  if (isInline(state, link)) {
    const url = link.getChild('URL')
    // `[text]()` has an empty destination.
    return url ? target(state.sliceDoc(url.from, url.to)) : null
  }
  return definedTarget(state, referenceLabel(state, link))
}

/**
 * Whether a `[…]…` node is a link in the export: one with a destination of
 * its own, even an empty one, or a reference whose label is defined. (`[sic]`
 * with no definition is text in brackets.)
 */
export const isLink = (state, link) => isInline(state, link) || definedTarget(state, referenceLabel(state, link)) !== null

/**
 * The link at `pos`, from the character after it or the one before.
 *
 * @param {import('@codemirror/state').EditorState} state
 * @param {number} pos
 * @returns {import('../links').Link|null}
 */
export const linkAt = (state, pos) => {
  const tree = syntaxTree(state)
  for (const side of [1, -1]) {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === 'Image') break
      if (node.name === 'Link') {
        const href = linkTargetOf(state, node)
        if (href) return follow(state, node.from, node.to, href)
        break
      }
      if (node.name === 'Autolink') {
        const url = node.getChild('URL')
        return url ? follow(state, node.from, node.to, state.sliceDoc(url.from, url.to)) : null
      }
      // A bare address, or a definition's target. (One inside a link, an
      // image or <…> is theirs: the loop goes on up to it.)
      if (node.name === 'URL' && !/^(?:Link|Image|Autolink)$/.test(node.parent?.name)) {
        return follow(state, node.from, node.to, target(state.sliceDoc(node.from, node.to)))
      }
    }
  }
  return null
}

/** Cmd/Ctrl+click on a Markdown link follows it. */
export const markdownLinks = openLinks(linkAt)
