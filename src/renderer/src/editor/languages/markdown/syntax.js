// The Markdown parser: CommonMark and GFM from @lezer/markdown (through
// @codemirror/lang-markdown), plus what MarkText's files hold beyond that,
// read the way the export reads it (src/common/marked/):
//
//   $…$            InlineMath          the next $ closes it, if no $ follows that one
//                                      and it does not look like the start of
//                                      another formula (common/marked/inlineMath.js);
//                                      a $ right after another $ opens nothing
//   $$…$$          InlineDisplayMath   on one line inside a paragraph
//   $$ … $$        DisplayMath         a block between two lines that are just $$
//   [^label]       FootnoteReference
//   [^label]: …    FootnoteDefinition  top level; continued by lines indented 4 spaces
//   \eqref{key}    EqRef               also \ref{key}: a reference to a \label in display math
//   ~x~            Strikethrough       as ~~x~~ is, when ~x~ is not subscript (the export's GFM del)
//   ~~~            (text)              three or more tildes in a row open and close nothing
//   ---            FrontMatter         YAML (or +++ TOML, ;;; JSON) on the first line, to the
//                                      matching closing line
//
// Lezer parses incrementally: after an edit only the changed region is read
// again. Blocks that run until a closing line (display math, front matter)
// run to the end of their container when the closing line is missing, the
// way fenced code does, so that typing the closing line anywhere below is
// an edit inside the block and the parse after it is the same as a fresh one.

import { Language } from '@codemirror/language'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { INLINE_MATH } from 'common/marked/inlineMath'

const DOLLAR = 36
const BACKSLASH = 92
const BRACKET = 91
const CARET = 94

// A line that opens or closes a display math block: just `$$`, after the
// markers of the blocks around it.
const isMathFence = (line) => line.next === DOLLAR && /^\$\$[ \t]*$/.test(line.text.slice(line.pos))

const isIndentedCode = (line) => line.indent - line.baseIndent >= 4

const DisplayMath = {
  defineNodes: [{ name: 'DisplayMath', block: true }, { name: 'DisplayMathMark' }],
  parseBlock: [{
    name: 'DisplayMath',
    parse(cx, line) {
      if (isIndentedCode(line) || !isMathFence(line)) return false
      const from = cx.lineStart + line.pos
      const marks = [cx.elt('DisplayMathMark', from, from + 2)]
      let to = from + 2
      // `line.depth` (how many enclosing blocks continue on this line) is not
      // in lezer's typings, but FencedCode ends on it the same way.
      while (cx.nextLine() && line.depth >= cx.depth) {
        for (const mark of line.markers) marks.push(mark)
        if (!isIndentedCode(line) && isMathFence(line)) {
          const at = cx.lineStart + line.pos
          marks.push(cx.elt('DisplayMathMark', at, at + 2))
          to = at + 2
          cx.nextLine()
          break
        }
        to = cx.lineStart + line.text.length
      }
      cx.addElement(cx.elt('DisplayMath', from, to, marks))
      return true
    },
    // A $$ line ends a paragraph above it.
    endLeaf: (cx, line) => !isIndentedCode(line) && isMathFence(line),
    before: 'Blockquote'
  }]
}

const FRONT_MATTER_FENCES = new Set(['---', '+++', ';;;'])

const FrontMatter = {
  defineNodes: [{ name: 'FrontMatter', block: true }, { name: 'FrontMatterMark' }],
  parseBlock: [{
    name: 'FrontMatter',
    parse(cx, line) {
      if (cx.lineStart !== 0 || !FRONT_MATTER_FENCES.has(line.text)) return false
      const fence = line.text
      const marks = [cx.elt('FrontMatterMark', 0, 3)]
      let to = 3
      while (cx.nextLine()) {
        if (line.text === fence) {
          marks.push(cx.elt('FrontMatterMark', cx.lineStart, cx.lineStart + 3))
          to = cx.lineStart + 3
          cx.nextLine()
          break
        }
        to = cx.lineStart + line.text.length
      }
      cx.addElement(cx.elt('FrontMatter', 0, to, marks))
      return true
    },
    before: 'LinkReference'
  }]
}

const FOOTNOTE_DEFINITION = /^\[\^([^^[\]\s]*[^^[\]\s\\])\]:/
const FOOTNOTE_REFERENCE = /^\[\^([^^[\]\s]*[^^[\]\s\\])\]/

const Footnotes = {
  defineNodes: [
    {
      name: 'FootnoteDefinition',
      block: true,
      // Lines indented four spaces (and blank lines) continue a footnote.
      composite(cx, line) {
        if (line.next !== -1 && line.indent < line.baseIndent + 4) return false
        line.moveBaseColumn(line.baseIndent + 4)
        return true
      }
    },
    { name: 'FootnoteReference' },
    { name: 'FootnoteMark' },
    { name: 'FootnoteLabel' }
  ],
  parseBlock: [{
    name: 'FootnoteDefinition',
    parse(cx, line) {
      if (cx.parentType().name !== 'Document' || line.indent !== 0) return false
      const found = FOOTNOTE_DEFINITION.exec(line.text)
      if (!found) return false
      const start = cx.lineStart
      const labelEnd = start + 2 + found[1].length
      // The composite's start is counted from the start of the line.
      cx.startComposite('FootnoteDefinition', 0)
      cx.addElement(cx.elt('FootnoteMark', start, start + 2))
      cx.addElement(cx.elt('FootnoteLabel', start + 2, labelEnd))
      cx.addElement(cx.elt('FootnoteMark', labelEnd, labelEnd + 2))
      line.moveBase(found[0].length)
      return null
    },
    // A definition at the start of a line ends the paragraph before it, as on
    // GitHub, so that definitions with no blank line between them stay apart.
    endLeaf: (cx, line) => line.indent === 0 && FOOTNOTE_DEFINITION.test(line.text),
    before: 'LinkReference'
  }],
  parseInline: [{
    name: 'FootnoteReference',
    parse(cx, next, pos) {
      if (next !== BRACKET || cx.char(pos + 1) !== CARET) return -1
      const found = FOOTNOTE_REFERENCE.exec(cx.slice(pos, cx.end))
      if (!found) return -1
      const labelEnd = pos + 2 + found[1].length
      return cx.addElement(cx.elt('FootnoteReference', pos, labelEnd + 1, [
        cx.elt('FootnoteMark', pos, pos + 2),
        cx.elt('FootnoteLabel', pos + 2, labelEnd),
        cx.elt('FootnoteMark', labelEnd, labelEnd + 1)
      ]))
    },
    before: 'Link'
  }]
}

// A $ right after an unescaped $ opens no formula: in `$$$$x $y$` the formula
// is `$y$`, not `$x $`. The export has the same rule (common/marked/inlineLexer.js).
const afterDollar = (cx, pos) => {
  if (pos <= cx.offset || cx.char(pos - 1) !== DOLLAR) return false
  let slashes = 0
  while (pos - 2 - slashes >= cx.offset && cx.char(pos - 2 - slashes) === BACKSLASH) slashes++
  return slashes % 2 === 0
}

const InlineMath = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'InlineDisplayMath' }, { name: 'InlineMathMark' }],
  parseInline: [{
    name: 'InlineMath',
    parse(cx, next, pos) {
      if (next !== DOLLAR || afterDollar(cx, pos)) return -1
      const text = cx.slice(pos, cx.end)
      if (text.charCodeAt(1) === DOLLAR) {
        // $$…$$ inside a paragraph: TeX up to the next $$, with no $ in it.
        const close = text.indexOf('$$', 2)
        if (close < 3 || text.slice(2, close).includes('$') || !/[^\\]/.test(text.slice(2, close))) return -1
        return cx.addElement(cx.elt('InlineDisplayMath', pos, pos + close + 2, [
          cx.elt('InlineMathMark', pos, pos + 2),
          cx.elt('InlineMathMark', pos + close, pos + close + 2)
        ]))
      }
      const found = INLINE_MATH.exec(text)
      if (!found) return -1
      const end = pos + found[0].length
      return cx.addElement(cx.elt('InlineMath', pos, end, [
        cx.elt('InlineMathMark', pos, pos + 1),
        cx.elt('InlineMathMark', end - 1, end)
      ]))
    },
    after: 'Escape'
  }]
}

const EQ_REF = /^\\(?:eqref|ref)\{([^{}\s]+)\}/

const EqRef = {
  defineNodes: [{ name: 'EqRef' }, { name: 'EqRefMark' }, { name: 'EqRefLabel' }],
  parseInline: [{
    name: 'EqRef',
    parse(cx, next, pos) {
      if (next !== BACKSLASH) return -1
      const found = EQ_REF.exec(cx.slice(pos, cx.end))
      if (!found) return -1
      const end = pos + found[0].length
      return cx.addElement(cx.elt('EqRef', pos, end, [
        cx.elt('EqRefMark', pos, end - found[1].length - 1),
        cx.elt('EqRefLabel', end - found[1].length - 1, end - 1),
        cx.elt('EqRefMark', end - 1, end)
      ]))
    },
    before: 'Escape'
  }]
}

const TILDE = 126
// Lezer's own test for punctuation beside a delimiter.
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\xA1\u2010-\u2027]/

// A delimiter of its own, so that one tilde closes only one tilde.
const SingleTildeDelim = { resolve: 'Strikethrough', mark: 'StrikethroughMark' }

/**
 * One tilde each side strikes through, as two do. The export reads both
 * (its marked: `del: /^(~~?)…\1/`); GFM's Strikethrough here reads two.
 * With subscripts on it comes after Subscript, so it takes only the `~x~`
 * that cannot be one (`~one two~`), as the export does.
 */
const singleTildeStrikethrough = (after) => ({
  parseInline: [{
    name: 'SingleTildeStrikethrough',
    parse(cx, next, pos) {
      if (next !== TILDE || cx.char(pos + 1) === TILDE || cx.char(pos - 1) === TILDE) return -1
      // Whether it can open or close, as for ~~ (lezer's Strikethrough).
      const before = cx.slice(pos - 1, pos)
      const after = cx.slice(pos + 1, pos + 2)
      const spaceBefore = /\s|^$/.test(before)
      const spaceAfter = /\s|^$/.test(after)
      const punctBefore = PUNCTUATION.test(before)
      const punctAfter = PUNCTUATION.test(after)
      return cx.addDelimiter(
        SingleTildeDelim,
        pos,
        pos + 1,
        !spaceAfter && (!punctAfter || spaceBefore || punctBefore),
        !spaceBefore && (!punctBefore || spaceAfter || punctAfter)
      )
    },
    after
  }]
})

/**
 * A run of three or more tildes is text: the export's del takes one or two
 * tildes and no more, while GFM's Strikethrough would take the last two of
 * a longer run.
 */
const TildeRun = {
  parseInline: [{
    name: 'TildeRun',
    parse(cx, next, pos) {
      if (next !== TILDE) return -1
      let end = pos
      while (cx.char(end) === TILDE) end++
      return end - pos >= 3 ? end : -1
    },
    before: 'Strikethrough'
  }]
}

const parsers = new Map()

/**
 * The Markdown language, configured as the user's preferences configure Muya's export.
 *
 * @param {{ superSubScript?: boolean, footnote?: boolean }} [options]
 *   `superSubScript`: read ^x^ and ~x~ as superscript and subscript.
 *   `footnote`: read [^label] and [^label]: as footnotes.
 */
export const markdownSyntax = ({ superSubScript = true, footnote = true } = {}) => {
  const key = `${superSubScript}/${footnote}`
  if (!parsers.has(key)) {
    const extensions = [FrontMatter, DisplayMath, InlineMath, EqRef, TildeRun]
    if (footnote) extensions.push(Footnotes)
    if (superSubScript) extensions.push(singleTildeStrikethrough('Subscript'))
    else extensions.push({ remove: ['Superscript', 'Subscript'] }, singleTildeStrikethrough('Strikethrough'))
    // markdownLanguage is CommonMark + GFM + super/subscript + emoji. Its data
    // facet is kept, so that lang-markdown's list commands know the language.
    // HTML inside the document is not parsed further: nothing here needs it.
    const parser = markdownLanguage.parser.configure(extensions)
    parsers.set(key, new Language(markdownLanguage.data, parser, [], 'markdown'))
  }
  return parsers.get(key)
}
