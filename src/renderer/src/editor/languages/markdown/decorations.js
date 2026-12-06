// How a Markdown document looks: what to draw over a range of it.
//
// The source is never hidden. Markup (`#`, `*`, `[`, `](url)`, `>`, list
// markers, HTML tags) is dimmed; what it means is shown on the text it applies
// to: heading sizes, emphasis, code font, underline, highlight. Inline
// formulas are rendered by KaTeX while the selection is away from them, and a
// task's `[ ]` is a checkbox. Blocks that are code or data rather than prose
// (fenced and indented code, $$ display math, tables, HTML blocks, front
// matter) are source lines, styled as code and not looked into.
//
// Everything is read from the syntax tree (syntax.js); nothing here keeps
// state of its own.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { inlineMath, mathSource, selectionTouches } from '../../widgets/math'
import { TaskWidget } from './tasks'

// How long one call may spend parsing the document up to the end of its range.
// A longer parse is finished in the background and the view asks again.
const PARSE_BUDGET_MS = 50

// Blocks shown as source lines.
const SOURCE_BLOCKS = new Set([
  'FencedCode',
  'CodeBlock',
  'HTMLBlock',
  'CommentBlock',
  'ProcessingInstructionBlock',
  'Table',
  'DisplayMath',
  'FrontMatter'
])

// Leaf blocks holding inline content (text, emphasis, links, math).
const INLINE_BLOCKS = new Set([
  'Paragraph',
  'Task',
  'LinkReference',
  'ATXHeading1',
  'ATXHeading2',
  'ATXHeading3',
  'ATXHeading4',
  'ATXHeading5',
  'ATXHeading6',
  'SetextHeading1',
  'SetextHeading2'
])

// The theme has four heading sizes; levels 5 and 6 look like 4.
const HEADING_CLASSES = {
  ATXHeading1: 'mt-h1',
  ATXHeading2: 'mt-h2',
  ATXHeading3: 'mt-h3',
  ATXHeading4: 'mt-h4',
  ATXHeading5: 'mt-h4',
  ATXHeading6: 'mt-h4',
  SetextHeading1: 'mt-h1',
  SetextHeading2: 'mt-h2'
}

// Inline spans and the class of their whole extent (their marks are dimmed inside).
const SPAN_CLASSES = {
  Emphasis: 'mt-em',
  StrongEmphasis: 'mt-strong',
  Strikethrough: 'mt-strike',
  InlineCode: 'mt-mono',
  Superscript: 'mt-sup',
  Subscript: 'mt-sub',
  Comment: 'mt-comment'
}

// Markup, dimmed.
const MARKUP = new Set([
  'HeaderMark',
  'QuoteMark',
  'ListMark',
  'EmphasisMark',
  'StrikethroughMark',
  'SuperscriptMark',
  'SubscriptMark',
  'CodeMark',
  'LinkMark',
  'LinkTitle',
  'LinkLabel',
  'FootnoteMark',
  'EqRefMark',
  'HTMLTag',
  'ProcessingInstruction'
])

// A URL is markup inside a link or image, and text when it stands alone
// (a bare https://… or the inside of <https://…>).
const URL_IS_MARKUP_IN = new Set(['Link', 'Image', 'LinkReference'])

// Keys shown as chips: [^note], \eqref{key}.
const CHIPS = new Set(['FootnoteLabel', 'EqRefLabel'])

// HTML tags that Muya writes for formats Markdown has no syntax for, and the
// few others that mean the same as a Markdown format. The text between an
// opening tag and its closing tag gets the class.
const HTML_TAG_CLASSES = {
  u: 'mt-underline',
  ins: 'mt-underline',
  mark: 'mt-highlight',
  sub: 'mt-sub',
  sup: 'mt-sup',
  em: 'mt-em',
  i: 'mt-em',
  strong: 'mt-strong',
  b: 'mt-strong',
  s: 'mt-strike',
  del: 'mt-strike',
  strike: 'mt-strike',
  code: 'mt-mono',
  kbd: 'mt-mono'
}

const HTML_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(?:\s[^>]*)?(\/?)>$/

/**
 * Read an inline HTML tag: { name, closing } for an opening or closing tag
 * of one of HTML_TAG_CLASSES, or null (other tags, self-closing tags).
 */
export const formatTag = (text) => {
  const found = HTML_TAG.exec(text)
  if (!found || found[3]) return null
  const name = found[2].toLowerCase()
  if (!(name in HTML_TAG_CLASSES)) return null
  return { name, closing: found[1] === '/' }
}

/**
 * Pair the format tags among the children of one node, in order: each closing
 * tag with the nearest unclosed opening tag of the same name. Tags left
 * unpaired are dropped, as are opening tags a closing tag skipped over.
 *
 * @param {import('@codemirror/state').EditorState} state
 * @param {import('@lezer/common').SyntaxNode} parent
 * @returns {Array<{name: string, open: {from: number, to: number}, close: {from: number, to: number}}>}
 */
export const tagPairs = (state, parent) => {
  const pairs = []
  const open = []
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'HTMLTag') continue
    const tag = formatTag(state.sliceDoc(child.from, child.to))
    if (!tag) continue
    if (!tag.closing) {
      open.push({ name: tag.name, from: child.from, to: child.to })
      continue
    }
    let k = open.length - 1
    while (k >= 0 && open[k].name !== tag.name) k--
    if (k < 0) continue
    const opening = open[k]
    open.length = k
    pairs.push({ name: tag.name, open: { from: opening.from, to: opening.to }, close: { from: child.from, to: child.to } })
  }
  return pairs
}

/**
 * Collects decorations, clipped to whole lines [from, to]: marks are cut at
 * the edges, widgets and line classes outside are left out, so that ranges
 * which share no line never produce the same decoration twice.
 */
class Output {
  constructor(state, from, to) {
    this.state = state
    this.from = from
    this.to = to
    this.specs = []
  }

  mark(from, to, cls) {
    from = Math.max(from, this.from)
    to = Math.min(to, this.to)
    if (to > from) this.specs.push({ from, to, class: cls })
  }

  widget(from, to, widget) {
    if (from >= this.from && to <= this.to) this.specs.push({ from, to, widget })
  }

  /** A class on every line [from, to] touches, within the range. */
  lines(from, to, cls) {
    const doc = this.state.doc
    const first = doc.lineAt(Math.max(from, this.from)).number
    const last = doc.lineAt(Math.min(to, this.to)).number
    for (let number = first; number <= last; number++) {
      const start = doc.line(number).from
      this.specs.push({ from: start, to: start, line: cls })
    }
  }

  /** Whatever inlineMath() or mathSource() returned. */
  add(specs) {
    for (const spec of specs) {
      if (spec.widget) this.widget(spec.from, spec.to, spec.widget)
      else this.mark(spec.from, spec.to, spec.class)
    }
  }
}

/** The inline content of a leaf block, and everything inside it. */
const inline = (node, out) => {
  const { state } = out
  for (const { name, open, close } of tagPairs(state, node)) {
    out.mark(open.to, close.from, HTML_TAG_CLASSES[name])
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const name = child.name
    if (name in SPAN_CLASSES) {
      out.mark(child.from, child.to, SPAN_CLASSES[name])
      inline(child, out)
    } else if (MARKUP.has(name)) {
      out.mark(child.from, child.to, 'mt-syntax')
    } else if (name === 'URL') {
      if (URL_IS_MARKUP_IN.has(node.name)) out.mark(child.from, child.to, 'mt-syntax')
    } else if (name === 'Escape') {
      out.mark(child.from, child.from + 1, 'mt-syntax')
    } else if (CHIPS.has(name)) {
      out.mark(child.from, child.to, 'mt-chip')
    } else if (name === 'InlineMath') {
      const formula = { from: child.from, to: child.to, contentFrom: child.from + 1, contentTo: child.to - 1 }
      // A formula across a line break stays source: a widget cannot replace a line break.
      const oneLine = state.doc.lineAt(child.from).to >= child.to
      out.add(oneLine ? inlineMath(state, formula) : mathSource(formula.from, formula.to, formula.contentFrom, formula.contentTo))
    } else if (name === 'InlineDisplayMath') {
      out.add(mathSource(child.from, child.to, child.from + 2, child.to - 2))
    } else if (name === 'TaskMarker') {
      if (selectionTouches(state.selection, child.from, child.to)) {
        out.mark(child.from, child.to, 'mt-syntax')
      } else {
        const checked = state.sliceDoc(child.from + 1, child.from + 2) !== ' '
        out.widget(child.from, child.to, new TaskWidget(checked))
      }
    } else if (child.firstChild) {
      inline(child, out)
    }
  }
}

/**
 * What to draw over the lines that [from, to] touches.
 *
 * @param {import('@codemirror/state').EditorState} state A state with the `markdown()` extension.
 * @param {number} from
 * @param {number} to
 * @returns {Array<{from: number, to: number, class?: string, widget?: import('@codemirror/view').WidgetType, line?: string}>}
 *   Marks (`class`), replacing widgets (`widget`) and line classes (`line`,
 *   with `from` the line's start and `to` equal to it), in no particular order.
 */
export const decorations = (state, from, to) => {
  const out = new Output(state, state.doc.lineAt(from).from, state.doc.lineAt(to).to)
  const tree = ensureSyntaxTree(state, out.to, PARSE_BUDGET_MS) ?? syntaxTree(state)
  let quoteDepth = 0
  tree.iterate({
    from: out.from,
    to: out.to,
    enter(ref) {
      const name = ref.name
      if (SOURCE_BLOCKS.has(name)) {
        out.lines(ref.from, ref.to, 'mt-source')
        return false
      }
      if (INLINE_BLOCKS.has(name)) {
        if (name in HEADING_CLASSES) out.mark(ref.from, ref.to, HEADING_CLASSES[name])
        inline(ref.node, out)
        return false
      }
      if (name === 'Blockquote') {
        // One rule for a quote, however deeply quotes nest in it.
        if (quoteDepth++ === 0) out.lines(ref.from, ref.to, 'mt-quote')
      } else if (name === 'HorizontalRule') {
        out.lines(ref.from, ref.to, 'mt-hr')
        out.mark(ref.from, ref.to, 'mt-syntax')
      } else if (MARKUP.has(name)) {
        out.mark(ref.from, ref.to, 'mt-syntax')
      } else if (CHIPS.has(name)) {
        out.mark(ref.from, ref.to, 'mt-chip')
      }
      return undefined
    },
    leave(ref) {
      if (ref.name === 'Blockquote') quoteDepth--
    }
  })
  return out.specs
}
