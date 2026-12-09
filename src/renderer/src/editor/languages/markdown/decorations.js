// How a Markdown document looks: what to draw over a range of it.
//
// Markup (`#`, `*`, `[`, `](url)`, `>`, list markers, HTML tags) is dimmed;
// what it means is shown on the text it applies to: heading sizes, emphasis,
// code font, links, underline, highlight. The markup of inline spans and of
// headings is hidden where the selection is not (below). Inline formulas are
// rendered by KaTeX while the selection is away from them, and a task's `[ ]`
// is a checkbox; which selection decides that is ../reveal.js's. Blocks that
// are code or data rather than prose (fenced and indented code, $$ display
// math, tables, HTML blocks, front matter) are source lines, styled as code
// and not looked into.
//
// A footnote whose reference and definition do not match, [^a] with no
// [^a]: or [^a]: with no [^a], is marked as such (mt-unmatched, with a
// tooltip): the export would print the reference's raw label, or a note that
// nothing points to.
//
// Fenced code tagged with a language Prism knows (```python) is coloured by
// it (../code.js). Brackets in code and math are matched at the caret
// (`bracketRegion`, ../brackets.js).
//
// Everything is read from the syntax tree (syntax.js); nothing here keeps
// state of its own beyond a cache of the footnote labels of each tree.

import { ensureSyntaxTree, syntaxTree, syntaxTreeAvailable } from '@codemirror/language'
import { inlineMath, mathSource } from '../../widgets/math'
import { HIDE_MARKS, revealSelection, selectionEndIn } from '../reveal'
import { TaskWidget } from './tasks'
import { isLink } from './links'
import { codeLanguage, codeTokens } from '../code'

// Markup is hidden where the selection is not, rather than only dimmed: the marks
// of an inline span (** * ~~ ` ^ ~, the < > of an autolink, the HTML tags of
// underline, highlight, sub- and superscript, an escape's backslash) while
// neither end of the selection is inside or beside the span, and a heading's
// #s while neither end is on its line. A link shows its [ ] while an end is
// in or beside it, and its target, (url "title") or [label], only while an
// end is in or beside the target, so that passing through the text of a link
// does not reflow the paragraph around a long address. Lists, quotes, images,
// footnotes, references and source blocks keep their markup on screen.
// HIDE_MARKS in ../reveal.js turns it off.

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

// The marks of each inline span, hidden with it.
const SPAN_MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'SuperscriptMark', 'SubscriptMark'])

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

// The footnote labels of a whole document, by syntax tree: how many times
// each is defined ([^a]:) and which are referred to ([^a]), or null while
// the tree does not reach the end of the document yet (the background parse
// is not forced: the view draws again when it is done).
const footnoteLabels = new WeakMap()
const footnotesOf = (state) => {
  if (!syntaxTreeAvailable(state, state.doc.length)) return null
  const tree = syntaxTree(state)
  if (!footnoteLabels.has(tree)) {
    const defined = new Map()
    const referred = new Set()
    tree.iterate({
      enter(ref) {
        if (SOURCE_BLOCKS.has(ref.name)) return false
        if (ref.name !== 'FootnoteLabel') return undefined
        const label = state.sliceDoc(ref.from, ref.to)
        if (ref.node.parent.name === 'FootnoteDefinition') defined.set(label, (defined.get(label) ?? 0) + 1)
        else referred.add(label)
        return false
      }
    })
    footnoteLabels.set(tree, { defined, referred })
  }
  return footnoteLabels.get(tree)
}

// What is wrong with a FootnoteLabel node, said for its tooltip, or null.
const footnoteProblem = (state, label) => {
  const footnotes = footnotesOf(state)
  if (!footnotes) return null
  const text = state.sliceDoc(label.from, label.to)
  const count = footnotes.defined.get(text) ?? 0
  if (label.parent.name === 'FootnoteDefinition') {
    if (count > 1) return `[^${text}]: is defined ${count} times; the export uses only one.`
    if (!footnotes.referred.has(text)) return `Nothing refers to this footnote: no [^${text}] in the text.`
  } else if (count === 0) {
    return `This footnote has no text: no [^${text}]: defines it.`
  }
  return null
}

// A key shown as a chip, marked as unmatched when it is a footnote's and the
// footnote's reference and definition do not match.
const chip = (state, node, out) => {
  const problem = node.name === 'FootnoteLabel' ? footnoteProblem(state, node) : null
  if (problem) out.mark(node.from, node.to, 'mt-chip mt-unmatched', problem)
  else out.mark(node.from, node.to, 'mt-chip')
}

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

  mark(from, to, cls, title) {
    from = Math.max(from, this.from)
    to = Math.min(to, this.to)
    if (to > from) this.specs.push(title ? { from, to, class: cls, title } : { from, to, class: cls })
  }

  widget(from, to, widget) {
    if (from >= this.from && to <= this.to) this.specs.push({ from, to, widget })
  }

  /**
   * Markup [from, to] that hides while no end of the selection is in
   * `reveal`, [from, to] of what it belongs to; `whole`, the extent of the
   * span or link it is a mark of, for moving and deleting by word (../words.js),
   * or undefined for a heading's #s. Line by line: a decoration from a view
   * plugin cannot hide a line break.
   */
  hide(from, to, reveal, whole) {
    const doc = this.state.doc
    const end = Math.min(to, this.to)
    for (let at = Math.max(from, this.from); at < end; at = doc.lineAt(at).to + 1) {
      const pieceTo = Math.min(end, doc.lineAt(at).to)
      if (pieceTo > at) this.specs.push({ from: at, to: pieceTo, hide: true, reveal, whole })
    }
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

/** The colours of a fence's code, by the language its info string names. */
const codeColours = (node, out) => {
  const info = node.getChild('CodeInfo')
  const code = node.getChild('CodeText')
  if (!info || !code || code.to <= out.from || code.from >= out.to) return
  const lang = codeLanguage(out.state.sliceDoc(info.from, info.to))
  if (!lang) return
  for (const token of codeTokens(out.state.sliceDoc(code.from, code.to), lang)) {
    out.mark(code.from + token.from, code.from + token.to, token.class)
  }
}

// Where brackets are matched: code (no escapes) and math (TeX).
const BRACKET_REGIONS = {
  CodeText: {},
  InlineMath: { tex: true, interval: true },
  DisplayMath: { tex: true, interval: true }
}

/**
 * The code or math the character at `at` is in, for ../brackets.js:
 * { from, to, tex?, interval? }, or null in prose.
 */
export const bracketRegion = (state, at) => {
  for (let node = syntaxTree(state).resolveInner(at, 1); node; node = node.parent) {
    const region = BRACKET_REGIONS[node.name]
    if (region) return { from: node.from, to: node.to, ...region }
  }
  return null
}

/** The inline content of a leaf block, and everything inside it. */
const inline = (node, out) => {
  const { state } = out
  for (const { name, open, close } of tagPairs(state, node)) {
    out.mark(open.to, close.from, HTML_TAG_CLASSES[name])
    const span = [open.from, close.to]
    out.hide(open.from, open.to, span, span)
    out.hide(close.from, close.to, span, span)
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const name = child.name
    if (name in SPAN_CLASSES) {
      out.mark(child.from, child.to, SPAN_CLASSES[name])
      const span = [child.from, child.to]
      for (let mark = child.firstChild; mark; mark = mark.nextSibling) {
        if (SPAN_MARKS.has(mark.name)) out.hide(mark.from, mark.to, span, span)
      }
      inline(child, out)
    } else if (name === 'Link' && isLink(state, child)) {
      // [text](target "title"), [text][label]: the text is the link.
      const [open, close] = child.getChildren('LinkMark')
      out.mark(open.to, close.from, 'mt-link')
      const link = [child.from, child.to]
      out.hide(child.from, open.to, link, link)
      out.hide(close.from, close.to, link, link)
      out.hide(close.to, child.to, [close.to, child.to], link)
      inline(child, out)
    } else if (name === 'Autolink') {
      const link = [child.from, child.to]
      for (const mark of child.getChildren('LinkMark')) out.hide(mark.from, mark.to, link, link)
      inline(child, out)
    } else if (MARKUP.has(name)) {
      out.mark(child.from, child.to, 'mt-syntax')
    } else if (name === 'URL') {
      if (URL_IS_MARKUP_IN.has(node.name)) out.mark(child.from, child.to, 'mt-syntax')
    } else if (name === 'Escape') {
      out.mark(child.from, child.from + 1, 'mt-syntax')
      out.hide(child.from, child.from + 1, [child.from, child.to], [child.from, child.to])
    } else if (CHIPS.has(name)) {
      chip(state, child, out)
    } else if (name === 'InlineMath') {
      const formula = { from: child.from, to: child.to, contentFrom: child.from + 1, contentTo: child.to - 1 }
      // A formula across a line break stays source: a widget cannot replace a line break.
      const oneLine = state.doc.lineAt(child.from).to >= child.to
      out.add(oneLine ? inlineMath(state, revealSelection(state), formula) : mathSource(formula.from, formula.to, formula.contentFrom, formula.contentTo))
    } else if (name === 'InlineDisplayMath') {
      out.add(mathSource(child.from, child.to, child.from + 2, child.to - 2))
    } else if (name === 'TaskMarker') {
      if (selectionEndIn(revealSelection(state), child.from, child.to)) {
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
 * Hide the #s of an ATX heading, and the spaces between them and its text,
 * while neither end of the selection is on its line.
 */
const atxMarks = (heading, out) => {
  const { state } = out
  const line = state.doc.lineAt(heading.from)
  const reveal = [line.from, line.to]
  const marks = heading.getChildren('HeaderMark')
  const opening = marks[0]
  const afterOpening = state.sliceDoc(opening.to, heading.to)
  const textFrom = opening.to + afterOpening.length - afterOpening.trimStart().length
  out.hide(opening.from, textFrom, reveal)
  if (marks.length > 1) {
    const closing = marks[marks.length - 1]
    const textTo = heading.from + state.sliceDoc(heading.from, closing.from).trimEnd().length
    out.hide(Math.max(textTo, textFrom), closing.to, reveal)
  }
}

/**
 * What to draw over the lines that [from, to] touches.
 *
 * @param {import('@codemirror/state').EditorState} state A state with the `markdown()` extension.
 * @param {number} from
 * @param {number} to
 * @returns {Array<{from: number, to: number, class?: string, title?: string, widget?: import('@codemirror/view').WidgetType, line?: string, hide?: true}>}
 *   Marks (`class`, with a tooltip `title` on some), replacing widgets (`widget`), line classes (`line`, with
 *   `from` the line's start and `to` equal to it) and hidden text (`hide`, each
 *   within one line), in no particular order.
 */
export const decorations = (state, from, to) => {
  const specs = describe(state, from, to)
  const selection = revealSelection(state)
  return specs
    .filter((spec) => !spec.hide || (HIDE_MARKS && !selectionEndIn(selection, spec.reveal[0], spec.reveal[1])))
    .concat(gaps(state, from, to))
}

/**
 * The blank line that separates a paragraph (or any block) from what follows
 * is drawn as a small gap, not a full empty row, so blocks are spaced as on a
 * page: `mt-gap` on the first blank line after a line of text, outside code
 * and other source blocks, while no caret is on it (a selection running
 * through it leaves it a gap, so that the text does not move under a drag).
 * Further blank lines keep their full height.
 */
const gaps = (state, from, to) => {
  const { doc } = state
  // As the markup does, the gaps follow the selection only once a click or
  // drag is over (../reveal.js), so the text does not move under the pointer.
  const selection = revealSelection(state)
  const tree = syntaxTree(state)
  const out = []
  const last = doc.lineAt(to).number
  for (let number = Math.max(2, doc.lineAt(from).number); number <= last; number++) {
    const line = doc.line(number)
    if (line.text.trim() !== '' || doc.line(number - 1).text.trim() === '') continue
    if (selection.ranges.some((range) => range.empty && range.head >= line.from && range.head <= line.to)) continue
    let inSource = false
    for (let node = tree.resolveInner(line.from, 1); node && !inSource; node = node.parent) {
      inSource = SOURCE_BLOCKS.has(node.name)
    }
    if (!inSource) out.push({ from: line.from, to: line.from, line: 'mt-gap' })
  }
  return out
}

/**
 * The markup over the lines that [from, to] touches that hides away from the
 * selection, hidden or not: [{ from, to, reveal, whole }] (see Output.hide).
 * For ../words.js.
 */
export const hideableMarks = (state, from, to) => describe(state, from, to).filter((spec) => spec.hide)

/** Every decoration over the lines that [from, to] touches, with all hideable markup hidden. */
const describe = (state, from, to) => {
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
        if (name === 'FencedCode') codeColours(ref.node, out)
        return false
      }
      if (INLINE_BLOCKS.has(name)) {
        if (name in HEADING_CLASSES) out.mark(ref.from, ref.to, HEADING_CLASSES[name])
        if (name.startsWith('ATXHeading')) atxMarks(ref.node, out)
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
        chip(state, ref.node, out)
      }
      return undefined
    },
    leave(ref) {
      if (ref.name === 'Blockquote') quoteDepth--
    }
  })
  return out.specs
}
