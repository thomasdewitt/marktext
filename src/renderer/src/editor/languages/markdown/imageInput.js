// Images into a Markdown document: an image file dropped on the editor, one
// pasted from the clipboard, and `insertImage` for a path from elsewhere.
// Nothing is copied, uploaded or embedded: the document gets `![name](path)`,
// a reference to the file where it already is (the "path" image insert
// action, which is what Muya did with Thomas's preferences). The path is
// relative to the document's folder when the document is saved and that is
// the shorter way to write it.
//
// A pasted image that is only pixels (a screenshot) has no file to refer to,
// so it is refused with a warning, as Muya refused it.
//
// What this needs from the app (the path module, the path of a dropped file,
// the path of a file copied to the clipboard, a way to warn) comes in the
// `imageHost` facet; `imageInput(host)` provides it and the event handlers.

import { Facet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { documentPath } from './images'
import { RAW_BLOCKS } from './commands'

/**
 * @typedef {object} ImageHost
 * @property {object} path Node's path module (the preload's `window.path`).
 * @property {(file: File) => string} pathOf The path of a dropped file, '' when it has none.
 * @property {() => string} clipboardFilePath The path of a file copied to the clipboard, or ''.
 * @property {(warning: {title: string, message: string}) => void} warn
 */

/** @type {Facet<ImageHost, ImageHost|null>} */
export const imageHost = Facet.define({ combine: (values) => values[0] ?? null })

// The file names Muya took for images (its IMAGE_EXT_REG).
const IMAGE_FILE = /\.(?:jpeg|jpg|png|gif|svg|webp)(?=\?|$)/i

/**
 * How the document refers to an image file.
 *
 * @param {string} filepath The image's path.
 * @param {string|null} pathname The document's path; null when it is not saved.
 * @param {object} path Node's path module.
 * @returns {string} The path, relative to the document's folder when that is
 *   shorter, with the characters that would end it or be read as URL syntax
 *   (%, space, #, parentheses) percent-encoded.
 */
export const imageSource = (filepath, pathname, path) => {
  let src = filepath
  if (pathname && path.isAbsolute(filepath)) {
    const relative = path.relative(path.dirname(pathname), filepath)
    // (Across Windows drives there is no relative path; `relative` is then absolute.)
    if (relative && !path.isAbsolute(relative) && relative.length < filepath.length) {
      src = relative.split(path.sep).join('/')
    }
  }
  return src.replace(/%/g, '%25').replace(/ /g, '%20').replace(/#/g, '%23').replace(/\(/g, '%28').replace(/\)/g, '%29')
}

/** `![name](src)` for an image file, the name being the file's name without its extension. */
export const imageMarkdown = (filepath, pathname, path) => {
  const name = path.basename(filepath).replace(/\.[^.]+$/, '')
  return `![${name.replace(/[[\]\\]/g, '\\$&')}](${imageSource(filepath, pathname, path)})`
}

/** Whether `pos` is in code, math or another block whose text is not markdown. */
const inRawBlock = (state, pos) => {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (RAW_BLOCKS.has(node.name) || node.name === 'InlineCode' || node.name === 'InlineMath') return true
  }
  return false
}

const hostOf = (state) => {
  const host = state.facet(imageHost)
  if (!host) throw new Error('No image host: add imageInput(host) to the editor.')
  return host
}

/** Replace [from, to) with `text`, the caret after it. False where an image cannot go. */
const insertAt = (view, from, to, text) => {
  if (inRawBlock(view.state, from) || inRawBlock(view.state, to)) return false
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    userEvent: 'input.image',
    scrollIntoView: true
  })
  view.focus()
  return true
}

/**
 * Put an image at the selection, in place of any selected text.
 *
 * @param {EditorView} view
 * @param {string} filepath The image's path.
 * @returns {boolean} False when the selection is in code or math.
 */
export const insertImage = (view, filepath) => {
  const { state } = view
  const { from, to } = state.selection.main
  return insertAt(view, from, to, imageMarkdown(filepath, state.facet(documentPath), hostOf(state).path))
}

/** A drop: the image files dropped, each at the drop position, one per line. */
export const dropImages = (event, view) => {
  const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith('image/'))
  if (files.length === 0) return false
  event.preventDefault()
  const { state } = view
  const host = hostOf(state)
  const paths = files.map((file) => host.pathOf(file)).filter((filepath) => filepath)
  if (paths.length === 0) {
    host.warn({ title: 'Drop image', message: 'The dropped image is not a file on disk, so there is nothing to refer to.' })
    return true
  }
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? state.selection.main.head
  const pathname = state.facet(documentPath)
  const text = paths.map((filepath) => imageMarkdown(filepath, pathname, host.path)).join('\n')
  if (!insertAt(view, pos, pos, text)) {
    host.warn({ title: 'Drop image', message: 'An image cannot go inside code or math.' })
  }
  return true
}

/**
 * A paste, when the clipboard holds an image and no HTML (as Muya decided):
 * a copied image file is referred to; an image that is only pixels is
 * refused. Anything else is left to the editor's own paste.
 */
export const pasteImage = (event, view) => {
  const data = event.clipboardData
  if (!data || data.getData('text/html')) return false
  const host = hostOf(view.state)
  const filepath = host.clipboardFilePath()
  if (filepath && IMAGE_FILE.test(filepath)) {
    event.preventDefault()
    if (!insertImage(view, filepath)) {
      host.warn({ title: 'Paste image', message: 'An image cannot go inside code or math.' })
    }
    return true
  }
  if ([...data.items].some((item) => item.type.startsWith('image/'))) {
    event.preventDefault()
    host.warn({
      title: 'Paste image',
      message:
        'No source file path available — drag a saved image from Finder, or paste a path. ' +
        'Pasting raw clipboard image data is disabled (would require copying to disk).'
    })
    return true
  }
  return false
}

/**
 * Dropping and pasting images, with what the app provides.
 *
 * @param {ImageHost} host
 */
export const imageInput = (host) => [imageHost.of(host), EditorView.domEventHandlers({ drop: dropImages, paste: pasteImage })]
