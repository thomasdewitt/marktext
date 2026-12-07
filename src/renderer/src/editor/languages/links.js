// Following links: Cmd (macOS) or Ctrl and a click on a link opens what it
// points to. A layer says what is a link and where it leads (`openLinks`,
// given the layer's `linkAt`); the app says how a web address or a file is
// opened and how the editor goes to a line (`linkHost`). The click does
// nothing else: the caret stays, and the editor's own Cmd/Ctrl+click (show
// this place in the preview) is left to clicks that are not on a link.
//
//   extensions: [markdown(), linkHost.of(host)]   (markdown() and latex() include openLinks)

import { Facet, Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

const IS_MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

/**
 * @typedef {object} LinkHost
 * @property {(href: string) => void} open Open a link's target as written: a web address, or
 *   a file named relative to the document's folder.
 * @property {(line: number) => void} goToLine Go to a line (from 1) of the document, as a jump
 *   to a heading from the sidebar does.
 */

/** @type {Facet<LinkHost, LinkHost|null>} */
export const linkHost = Facet.define({ combine: (values) => values[0] ?? null })

/**
 * A link a layer found: where it is, and either the target to open or the
 * line to go to (null for a `#name` no heading has).
 *
 * @typedef {{from: number, to: number, href: string}|{from: number, to: number, line: number|null}} Link
 */

/** Whether the point (x, y) is over the text between `from` and `to` as drawn. */
const isOver = (view, from, to, x, y) => {
  const start = view.domAtPos(from)
  const end = view.domAtPos(to)
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  return [...range.getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
}

/**
 * Cmd/Ctrl+click on a link follows it. Ahead of the editor's own handler, so
 * a click that lands on a link does not also reveal the place in the preview.
 *
 * @param {(state: import('@codemirror/state').EditorState, pos: number) => Link|null} linkAt
 *   The link at a place in the document, or null when there is none.
 */
export const openLinks = (linkAt) =>
  Prec.high(
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const mod = IS_MAC ? event.metaKey : event.ctrlKey
        if (!mod || event.button !== 0 || event.shiftKey || event.altKey) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos === null) return false
        const link = linkAt(view.state, pos)
        // The place nearest the pointer can be a link's end with the pointer past it.
        if (!link || !isOver(view, link.from, link.to, event.clientX, event.clientY)) return false
        event.preventDefault()
        const host = view.state.facet(linkHost)
        if (!host) throw new Error('A link was followed in an editor that has no linkHost')
        if ('href' in link) host.open(link.href)
        else if (link.line !== null) host.goToLine(link.line)
        return true
      }
    })
  )
