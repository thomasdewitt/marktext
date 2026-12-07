// Opening a PDF with pdf.js in the renderer, and reading a page's words.
//
// The file is read with Node's fs (the editor windows run with Node
// integration), so no bytes cross IPC and nothing has to be registered in
// the main process. pdf.js parses pages only when asked, so a 170-page
// document opens about as fast as a short one: reading the file and the
// page sizes is all that happens up front.

import fs from 'fs'
// The legacy build: pdf.js 6.5 calls JavaScript built-ins newer than Electron
// 38's Chromium has (Map.prototype.getOrInsertComputed, Promise.try, ...),
// which the legacy build brings along.
import { getDocument, GlobalWorkerOptions, OPS, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { mediaHeight, pageGlyphs, pageWords } from './pageText'

GlobalWorkerOptions.workerSrc = workerUrl

// One pdf.js worker for every document opened. A live build puts a new PDF
// on show every couple of seconds while typing; with a worker of its own,
// each would start a worker and parse pdf.js's worker script again. A worker
// handed to getDocument is not the document's, so closing it leaves the
// worker running.
let worker = null
const sharedWorker = () => {
  if (!worker || worker.destroyed) worker = new PDFWorker()
  return worker
}

/**
 * Open a PDF.
 * @returns {Promise<{doc, pages: object[], sizes: Array<{width, height}>, close: () => Promise<void>}>}
 *   `pages` are pdf.js page proxies (index 0 is page 1); `sizes` their
 *   unrotated-view sizes in PDF points.
 */
export const openPdf = async (pdfPath) => {
  const data = new Uint8Array(await fs.promises.readFile(pdfPath))
  const task = getDocument({ data, isEvalSupported: false, verbosity: 0, worker: sharedWorker() })
  const doc = await task.promise
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)))
  const sizes = pages.map((page) => {
    const viewport = page.getViewport({ scale: 1 })
    return { width: viewport.width, height: viewport.height }
  })
  return { doc, pages, sizes, close: () => task.destroy() }
}

// A loaded font by name, once pdf.js has it.
const fontOf = (page, name) =>
  new Promise((resolve) => {
    page.commonObjs.get(name, resolve, () => resolve(null))
  })

/**
 * The words of a page, with every character boundary's position (see
 * pageText.js), in the SyncTeX frame. Each word also gets `page` (1-based).
 */
export const readWords = async (page) => {
  const operatorList = await page.getOperatorList()
  const names = new Set()
  operatorList.fnArray.forEach((fn, i) => {
    if (fn === OPS.setFont) names.add(operatorList.argsArray[i][0])
  })
  const fonts = new Map()
  await Promise.all([...names].map(async (name) => fonts.set(name, await fontOf(page, name))))
  const words = pageWords(pageGlyphs(operatorList, OPS, (name) => fonts.get(name) || null), mediaHeight(page.view))
  for (const word of words) word.page = page.pageNumber
  return words
}

/**
 * A point on a page's canvas (CSS pixels from its top-left corner) in the
 * SyncTeX frame: PDF points from the media box's top-left corner, y down.
 */
export const toPdfPosition = (page, viewport, px, py) => {
  const [x, y] = viewport.convertToPdfPoint(px, py)
  return { page: page.pageNumber, x, y: mediaHeight(page.view) - y }
}

/** A box in the SyncTeX frame as a rectangle on the page's canvas, in CSS pixels. */
export const toPageRect = (page, viewport, box) => {
  const height = mediaHeight(page.view)
  const [x1, y1] = viewport.convertToViewportPoint(box.x, height - box.y)
  const [x2, y2] = viewport.convertToViewportPoint(box.x + box.width, height - box.y - box.height)
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}
