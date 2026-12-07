// The ids an export gives headings (`<h2 id="…">`), for following a `#id`
// link inside the document being edited.

import Lexer from './lexer'
import InlineLexer from './inlineLexer'
import Slugger from './slugger'
import TextRenderer from './textRenderer'
import defaultOptions from './options'
import { unescape } from './utils'

/**
 * The ids of headings whose texts are `texts`, in document order, as
 * parser.js makes them: the heading's markdown read as plain text, made a
 * slug, and numbered (`-1`, `-2`) when an earlier heading has the same slug.
 *
 * @param {string[]} texts Each heading's text, without its `#` marks or underline.
 * @param {string} markdown The whole document, for the reference links a heading may use.
 * @returns {string[]}
 */
export const headingIds = (texts, markdown) => {
  const options = Object.assign({}, defaultOptions)
  const { links, footnotes } = new Lexer(options).lex(markdown)
  const plainText = new InlineLexer(links, footnotes, Object.assign({}, options, { renderer: new TextRenderer() }))
  const slugger = new Slugger()
  return texts.map((text) => slugger.slug(unescape(plainText.output(text))))
}
