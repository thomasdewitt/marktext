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

import { latex, outline as latexOutline } from './latex'
import {
  markdown,
  outline as markdownOutline,
  commands as markdownCommands,
  activeFormats as markdownActiveFormats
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

const menuNameOfFormat = Object.fromEntries(Object.entries(MARKDOWN_FORMATS).map(([menuName, name]) => [name, menuName]))

const layers = {
  latex: { extension: () => latex(), outline: latexOutline },
  markdown: {
    extension: ({ pathname, superSubScript, footnote }) => markdown({ pathname, superSubScript, footnote }),
    outline: markdownOutline,
    format: commandsByMenuName(MARKDOWN_FORMATS, markdownCommands),
    paragraph: commandsByMenuName(MARKDOWN_PARAGRAPHS, markdownCommands),
    activeFormats: (state) => markdownActiveFormats(state).map((name) => menuNameOfFormat[name])
  }
}

/**
 * @param {'markdown'|'latex'|'text'} kind
 * @returns {object|null} The layer (see the top of this file), or null for a kind shown as plain text.
 */
export const languageLayer = (kind) => layers[kind] || null
