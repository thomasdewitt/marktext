// Images: below a line holding `![alt](path)`, the image itself, at most as
// wide as the text column. The source line stays as it is.
//
// A relative path is read against the folder of the file being edited (the
// `documentPath` facet), as Muya did; URLs (https:, data:, file:) are used as
// they are. An image that does not load takes no room, so a missing file
// shows nothing.
//
// The widgets live in a state field rather than a view plugin, because
// CodeMirror takes block widgets only from state. The field keeps where every
// `![` in the document is, updated edit by edit (only changed lines are read
// again), and asks the syntax tree which of them start an image, so that one
// inside code or math is not one.

import { Facet, MapMode, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'

/** The path of the file being edited, or null for a file not yet saved. */
export const documentPath = Facet.define({ combine: (values) => values[0] ?? null })

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/

/**
 * Where to load an image from.
 *
 * @param {string} src The image's path or URL, as written in the document.
 * @param {string|null} pathname The document's own path.
 * @returns {string|null} A URL, or null when there is none: a relative path
 *   in a file not yet saved, or a src that is not a URL or a path.
 */
export const imageURL = (src, pathname) => {
  if (SCHEME.test(src) && !WINDOWS_DRIVE.test(src)) return src
  let base
  if (pathname) {
    const folder = pathname.replace(/\\/g, '/').replace(/\/[^/]*$/, '')
    // Each folder name is encoded, so that a # or % in one is a character, not URL syntax.
    const encoded = folder
      .split('/')
      .map((part) => (/^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)))
      .join('/')
    base = `file://${encoded.startsWith('/') ? '' : '/'}${encoded}/`
  } else if (src.startsWith('/') || WINDOWS_DRIVE.test(src)) {
    base = 'file:///'
  } else {
    return null
  }
  try {
    return new URL(WINDOWS_DRIVE.test(src) ? `/${src}` : src, base).href
  } catch {
    return null
  }
}

/** Every `![` in [from, to), as document offsets. */
const findStarts = (state, from, to, out) => {
  const text = state.sliceDoc(from, to)
  for (let at = text.indexOf('!['); at >= 0; at = text.indexOf('![', at + 2)) out.push(from + at)
  return out
}

/**
 * The image that starts at `start`, if one does: its src, alt text and end.
 * Images in tables are left out (a table is shown as source), and so are
 * reference images, `![alt][ref]`, which have no src of their own.
 */
const imageAt = (state, tree, start) => {
  let node = tree.resolveInner(start, 1)
  while (node && !(node.name === 'Image' && node.from === start)) node = node.parent
  if (!node) return null
  for (let up = node.parent; up; up = up.parent) if (up.name === 'Table') return null
  const url = node.getChild('URL')
  if (!url) return null
  const marks = node.getChildren('LinkMark')
  const altTo = marks.length > 1 ? marks[1].from : start + 2
  let src = state.sliceDoc(url.from, url.to)
  if (src.startsWith('<') && src.endsWith('>')) src = src.slice(1, -1)
  return { src, alt: state.sliceDoc(start + 2, altTo), to: node.to }
}

// What is known about each image URL: its natural size once it has loaded
// (so that a widget drawn again reserves its room before the image decodes),
// its height in the editor (for CodeMirror's estimate of lines off screen),
// and which ones failed to load.
const sizes = new Map()
const heights = new Map()
const failed = new Set()

/** An image below its line. */
export class ImageWidget extends WidgetType {
  /**
   * @param {string} url
   * @param {string} alt
   */
  constructor(url, alt) {
    super()
    this.url = url
    this.alt = alt
  }

  eq(other) {
    return other.url === this.url && other.alt === this.alt
  }

  get estimatedHeight() {
    return heights.get(this.url) ?? -1
  }

  toDOM(view) {
    const box = document.createElement('div')
    box.className = 'mt-image'
    const img = document.createElement('img')
    img.alt = this.alt
    img.draggable = false
    // At most the column's width, keeping the image's proportions.
    img.style.display = 'block'
    img.style.maxWidth = '100%'
    img.style.height = 'auto'
    const size = sizes.get(this.url)
    if (size) {
      img.width = size.width
      img.height = size.height
    }
    if (failed.has(this.url)) box.style.display = 'none'
    img.addEventListener('load', () => {
      sizes.set(this.url, { width: img.naturalWidth, height: img.naturalHeight })
      failed.delete(this.url)
      box.style.display = ''
      view.requestMeasure({ read: () => box.offsetHeight, write: (height) => heights.set(this.url, height) })
    })
    img.addEventListener('error', () => {
      failed.add(this.url)
      heights.set(this.url, 0)
      box.style.display = 'none'
      view.requestMeasure()
    })
    img.src = this.url
    box.appendChild(img)
    return box
  }

  // A click on the image puts the caret on its line.
  ignoreEvent() {
    return false
  }
}

/** The image widgets for the starts that begin an image, sorted. */
const buildWidgets = (state, starts) => {
  const tree = syntaxTree(state)
  const pathname = state.facet(documentPath)
  const ranges = []
  for (const start of starts) {
    const image = imageAt(state, tree, start)
    if (!image) continue
    const url = imageURL(image.src, pathname)
    if (url === null) continue
    const widget = new ImageWidget(url, image.alt)
    // Below the line the image ends on: at the start of the next line, before
    // it. (At the end of the image's own line, after it, typing at the end of
    // that line took the line break after it away.)
    const line = state.doc.lineAt(image.to)
    ranges.push(
      line.number < state.doc.lines
        ? Decoration.widget({ widget, block: true, side: -1 }).range(line.to + 1)
        : Decoration.widget({ widget, block: true, side: 1 }).range(line.to)
    )
  }
  return Decoration.set(ranges, true)
}

/** The starts after a change: those on unchanged lines moved along, changed lines read again. */
const rescan = (starts, transaction) => {
  const { changes, state } = transaction
  const reread = []
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const from = state.doc.lineAt(fromB).from
    const to = state.doc.lineAt(toB).to
    const last = reread[reread.length - 1]
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else reread.push([from, to])
  })
  const inReread = (pos) => reread.some(([from, to]) => pos >= from && pos <= to)
  const next = []
  for (const start of starts) {
    const moved = changes.mapPos(start, 1, MapMode.TrackDel)
    if (moved !== null && !inReread(moved)) next.push(moved)
  }
  for (const [from, to] of reread) findStarts(state, from, to, next)
  return next.sort((a, b) => a - b)
}

/** The images of a document, as block widgets below their lines. */
export const images = StateField.define({
  create(state) {
    const starts = findStarts(state, 0, state.doc.length, [])
    return { starts, decorations: buildWidgets(state, starts) }
  },
  update(value, transaction) {
    const { state, startState } = transaction
    const treeChanged = syntaxTree(state) !== syntaxTree(startState)
    const pathChanged = state.facet(documentPath) !== startState.facet(documentPath)
    if (!transaction.docChanged && !treeChanged && !pathChanged) return value
    const starts = transaction.docChanged ? rescan(value.starts, transaction) : value.starts
    return { starts, decorations: buildWidgets(state, starts) }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations)
})

/**
 * The images a state shows: [{ line, url, alt }], `line` being the 1-based
 * number of the line each is drawn below.
 */
export const shownImages = (state) => {
  const found = []
  const cursor = state.field(images).decorations.iter()
  for (; cursor.value; cursor.next()) {
    const { spec } = cursor.value
    // A widget before a line is below the one above it.
    const line = state.doc.lineAt(cursor.from).number - (spec.side < 0 ? 1 : 0)
    found.push({ line, url: spec.widget.url, alt: spec.widget.alt })
  }
  return found
}
