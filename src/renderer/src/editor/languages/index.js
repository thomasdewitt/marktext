// The language layer for each kind of document (see common/filesystem/documentKind).
// A layer is what makes source read as formatted text; a kind without one is
// shown as it is.
//
// A layer has:
//   extension(options)   everything the editor needs for the kind. `options`
//                        is { pathname, superSubScript, footnote }; a layer
//                        takes what it uses.
//   outline(text)        the headings, as [{ level, title, line }]
// and, when the Format and Paragraph menus apply to the kind:
//   format, paragraph    by the name a menu item sends, the command it runs
//                        (a CodeMirror command: ({ state, dispatch }) => boolean)
//   activeFormats(state) the Format menu names in force at the selection
//   activeParagraphs(state) the Paragraph menu names of what the caret is in
// and, for pairs while typing (editor/autoPair.js):
//   pairs                { markers, isLiteral(state, pos) }: the markers the
//                        kind pairs, and where they are ordinary characters

import { syntaxTree } from '@codemirror/language'
import { latex, outline as latexOutline, isLiteral as isLatexLiteral } from './latex'
import {
  markdown,
  outline as markdownOutline,
  commands as markdownCommands,
  activeFormats as markdownActiveFormats,
  activeParagraphs as markdownActiveParagraphs
} from './markdown'

// The Format menu's names (src/main/menu/actions/format.js) and the layer's.
const MARKDOWN_FORMATS = {
  strong: 'strong',
  em: 'emphasis',
  u: 'underline',
  mark: 'highlight',
  sup: 'superscript',
  sub: 'subscript',
  inline_code: 'inlineCode',
  inline_math: 'inlineMath',
  del: 'strikethrough',
  link: 'link',
  image: 'image',
  clear: 'clearFormat'
}

// The Paragraph menu's names (src/main/menu/actions/paragraph.js) and the layer's.
const MARKDOWN_PARAGRAPHS = {
  'heading 1': 'heading1',
  'heading 2': 'heading2',
  'heading 3': 'heading3',
  'heading 4': 'heading4',
  'heading 5': 'heading5',
  'heading 6': 'heading6',
  'upgrade heading': 'promoteHeading',
  'degrade heading': 'demoteHeading',
  paragraph: 'paragraph',
  'reset-to-paragraph': 'paragraph',
  table: 'table',
  pre: 'codeFence',
  mathblock: 'mathBlock',
  html: 'htmlBlock',
  blockquote: 'quote',
  // The menu sends ol-order; the command palette (renderer/src/commands) ol-bullet.
  'ol-order': 'orderedList',
  'ol-bullet': 'orderedList',
  'ul-bullet': 'bulletList',
  'ul-task': 'taskList',
  'loose-list-item': 'looseListItem',
  hr: 'horizontalRule',
  'front-matter': 'frontMatter'
}

const commandsByMenuName = (names, commands) =>
  Object.fromEntries(Object.entries(names).map(([menuName, name]) => [menuName, commands[name]]))

/** The menu's name of each of the layer's, the first where several menu names share one. */
const menuNames = (names) => {
  const byName = {}
  for (const [menuName, name] of Object.entries(names)) byName[name] ??= menuName
  return byName
}
const menuNameOfFormat = menuNames(MARKDOWN_FORMATS)
const menuNameOfParagraph = menuNames(MARKDOWN_PARAGRAPHS)

// Code and math in Markdown, where `_` and `$` are not markers.
const MARKDOWN_LITERAL = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'InlineMath', 'InlineDisplayMath', 'DisplayMath'])
const isMarkdownLiteral = (state, pos) => {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (MARKDOWN_LITERAL.has(node.name)) return true
  }
  return false
}

const layers = {
  latex: { extension: () => latex(), outline: latexOutline, pairs: { markers: '$', isLiteral: isLatexLiteral } },
  markdown: {
    extension: ({ pathname, superSubScript, footnote }) => markdown({ pathname, superSubScript, footnote }),
    outline: markdownOutline,
    format: commandsByMenuName(MARKDOWN_FORMATS, markdownCommands),
    paragraph: commandsByMenuName(MARKDOWN_PARAGRAPHS, markdownCommands),
    activeFormats: (state) => markdownActiveFormats(state).map((name) => menuNameOfFormat[name]),
    activeParagraphs: (state) => markdownActiveParagraphs(state).map((name) => menuNameOfParagraph[name]),
    pairs: { markers: '_$', isLiteral: isMarkdownLiteral }
  }
}

/**
 * @param {'markdown'|'latex'|'text'} kind
 * @returns {object|null} The layer (see the top of this file), or null for a kind shown as plain text.
 */
export const languageLayer = (kind) => layers[kind] || null
