// Sync between a blog post's page and its note, the editor's side; the
// page's side is the blog preview's preload (src/preload/blogPreview.js).
// Both find words, not positions (src/common/blogSync/match.js), so the note
// may differ from the page shown: it is the editor's text, saved or not.
//
// A Cmd/Ctrl-click on the page sends `{ context }`, the words around the
// place clicked; the other way, the page is sent `{ context }` for the
// caret, and the preload finds it on the page.

import { noteContextAt, noteIndexOfClick } from 'common/blogSync/match'

/**
 * Where in the note a click on its page was.
 *
 * @param {string} text The note, as the editor holds it.
 * @param {{context: object}} click What the page sent.
 * @returns {{index: number, kind: string} | null} The index in `text` for
 *   the caret, and what is there ('text', 'math', 'footnote', 'image',
 *   'eqnum', 'ref'); null when the words are not in the note.
 */
export const sourceOfPageClick = (text, click) => (click && click.context ? noteIndexOfClick(text, click.context) : null)

/**
 * What the page is sent to show the place at index `index` of the note, or
 * null when there are no words to find it by.
 */
export const pagePlaceOfSource = (text, index) => {
  const context = noteContextAt(text, index)
  return context ? { context } : null
}
