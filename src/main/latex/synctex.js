// SyncTeX: which source line made a place in the PDF, and where in the PDF a
// source line went.
//
// pdfLaTeX, LuaLaTeX and XeLaTeX run with -synctex=1 write `<name>.synctex.gz`
// beside the PDF: for every page, the boxes TeX shipped out (one per printed
// line, and the boxes inside them), with the input file and line that made
// each, and the kerns, glue and math nodes inside the lines, each with its
// own line. pdfTeX records no column, and a paragraph written on one line
// gives every node of it the same line, so this is the first, paragraph-
// accurate stage of sync; syncMatch.js finds the character.
//
// The file is read here rather than through the `synctex` program: parsing
// it once per build (about 30 ms for a 40-page paper) makes every later
// question a lookup, where the program would reread the whole file for each
// click.
//
// Coordinates are PDF points (1/72 inch) from the top-left corner of the
// page's media box, y downward: the frame TeX itself places things in.

import fs from 'fs/promises'
import path from 'path'
import zlib from 'zlib'

// TeX's points (1/72.27 inch) are 65536 scaled points; PDF points are 1/72 inch.
const SP_TO_BP = 72 / 72.27 / 65536

// A record line: type, then `tag,line:h,v` and, for boxes, `:W,H,D` (a kern
// has only `:W`). Some writers add `,column` after the line; it is read and
// ignored, since it is never more than -1 or 0 in practice.
const RECORD = /^([[(hvxkg$r])(\d+),(-?\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?$/

/**
 * Parse the text of a `.synctex` file.
 *
 * @returns {{
 *   inputs: Map<number, string>,   tag → input file, as written (see `normalizeInput`)
 *   pages: Array<{ boxes: object[], nodes: object[] }>   by page number, 1-based (index 0 unused)
 * }}
 *   A box is a printed line or a box inside one: { tag, line, left, top,
 *   width, height, baseline, depth, parent } (`parent` the index of the
 *   enclosing hbox in `boxes`, or -1). A node is a kern, glue, math or
 *   current-point record, or a void box or rule: { tag, line, x, y, width,
 *   box } with `box` the index of its innermost hbox, or -1.
 */
export const parseSynctex = (text) => {
  const inputs = new Map()
  const pages = []
  let unit = 1
  let magnification = 1000
  let xOffset = 0
  let yOffset = 0
  let scale = SP_TO_BP

  let page = null
  // Open boxes, innermost last: { kind: '[' | '(', index } (index into page.boxes for hboxes).
  const open = []
  const innermostHbox = () => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].kind === '(') return open[i].index
    return -1
  }

  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    const line = text.slice(start, end)
    start = end + 1
    if (!line) continue

    const kind = line[0]
    if (page) {
      if (kind === ')' || kind === ']') {
        open.pop()
        continue
      }
      if (kind === '}') {
        page = null
        open.length = 0
        continue
      }
      const m = RECORD.exec(line)
      if (m) {
        const tag = +m[2]
        const lineNo = +m[3]
        const x = (+m[4] + xOffset) * scale
        const y = (+m[5] + yOffset) * scale
        const w = m[6] === undefined ? 0 : +m[6] * scale
        const h = m[7] === undefined ? 0 : +m[7] * scale
        const d = m[8] === undefined ? 0 : +m[8] * scale
        if (kind === '(' || kind === '[') {
          if (kind === '(') {
            page.boxes.push({ tag, line: lineNo, left: x, top: y - h, width: w, height: h + d, baseline: y, parent: innermostHbox() })
            open.push({ kind, index: page.boxes.length - 1 })
          } else {
            open.push({ kind, index: -1 })
          }
        } else if (kind === 'h' || kind === 'v' || kind === 'r') {
          // A void box or a rule: a node with an extent (an image is one of these, or an hbox).
          page.nodes.push({ type: kind, tag, line: lineNo, x, y, width: w, top: y - h, bottom: y + d, box: innermostHbox() })
        } else {
          page.nodes.push({ type: kind, tag, line: lineNo, x, y, width: w, top: y, bottom: y, box: innermostHbox() })
        }
      }
      continue
    }

    if (kind === '{') {
      const number = +line.slice(1)
      page = { boxes: [], nodes: [] }
      pages[number] = page
      open.length = 0
    } else if (line.startsWith('Input:')) {
      const colon = line.indexOf(':', 6)
      inputs.set(+line.slice(6, colon), line.slice(colon + 1))
    } else if (line.startsWith('Unit:')) {
      unit = +line.slice(5)
    } else if (line.startsWith('Magnification:')) {
      magnification = +line.slice(14)
    } else if (line.startsWith('X Offset:')) {
      xOffset = +line.slice(9)
    } else if (line.startsWith('Y Offset:')) {
      yOffset = +line.slice(9)
    } else if (line.startsWith('Content:')) {
      scale = SP_TO_BP * unit * (magnification / 1000)
    }
  }
  for (let i = 1; i < pages.length; i++) if (!pages[i]) pages[i] = { boxes: [], nodes: [] }
  return { inputs, pages }
}

/** An input path as SyncTeX writes it (`/a/./b.tex`), made absolute and normal. */
export const normalizeInput = (file, pdfDir) => path.normalize(path.isAbsolute(file) ? file : path.join(pdfDir, file))

// Parsed files by PDF path: { stamp, data }. A rebuild changes the stamp.
const cache = new Map()

const synctexPath = (pdfPath) => pdfPath.replace(/\.pdf$/i, '.synctex.gz')

/**
 * The parsed SyncTeX data of a PDF, read once per build.
 * @throws code 'NO_SYNCTEX' when the PDF has no `.synctex.gz` beside it.
 */
export const readSynctex = async (pdfPath) => {
  const file = synctexPath(pdfPath)
  let stat
  try {
    stat = await fs.stat(file)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw Object.assign(new Error(`No SyncTeX file beside ${pdfPath}`), { code: 'NO_SYNCTEX' })
    }
    throw error
  }
  const stamp = `${stat.mtimeMs}:${stat.size}`
  const cached = cache.get(pdfPath)
  if (cached && cached.stamp === stamp) return cached.data

  const raw = await fs.readFile(file)
  const parsed = parseSynctex(zlib.gunzipSync(raw).toString('utf8'))
  const dir = path.dirname(pdfPath)
  const files = new Map()
  for (const [tag, input] of parsed.inputs) files.set(tag, normalizeInput(input, dir))
  const data = { files, pages: parsed.pages }
  cache.set(pdfPath, { stamp, data })
  return data
}

// A PDF built without SyncTeX (outside MarkText) has no places to give.
const noSynctex = (value) => (error) => {
  if (error.code === 'NO_SYNCTEX') return value
  throw error
}

// Distance from a point to a rectangle (0 inside).
const distanceToRect = (x, y, left, top, right, bottom) => {
  const dx = x < left ? left - x : x > right ? x - right : 0
  const dy = y < top ? top - y : y > bottom ? y - bottom : 0
  return Math.hypot(dx, dy)
}

/**
 * The printed line (hbox) at or nearest a point, and the node in it nearest
 * the point: the pure part of `pdfToSource`.
 *
 * Among the hboxes containing the point the smallest wins (a box inside a
 * line, such as inline math, before the line). Inside it, the node to the
 * left of the point that is nearest wins, since a node marks where the
 * material it was made with ends (a kern is the space after a word). With
 * no box containing the point, the nearest node on the page decides.
 *
 * @returns {{tag: number, line: number} | null}
 */
export const lookupPoint = (page, x, y) => {
  if (!page || (!page.boxes.length && !page.nodes.length)) return null

  let best = -1
  let bestArea = Infinity
  page.boxes.forEach((box, index) => {
    if (x < box.left || x > box.left + box.width || y < box.top || y > box.top + box.height) return
    const area = box.width * box.height
    if (area < bestArea) {
      best = index
      bestArea = area
    }
  })

  // A void box or rule containing the point (an image) answers for itself.
  for (const node of page.nodes) {
    if ((node.type === 'h' || node.type === 'v' || node.type === 'r') && node.width > 0 && node.bottom > node.top) {
      if (x >= node.x && x <= node.x + node.width && y >= node.top && y <= node.bottom) {
        if (best === -1 || node.width * (node.bottom - node.top) < bestArea) return { tag: node.tag, line: node.line }
      }
    }
  }

  if (best !== -1) {
    // The nearest node of this box on the left of the point, else on its right.
    let left = null
    let right = null
    for (const node of page.nodes) {
      if (node.box !== best) continue
      if (node.x <= x) {
        if (!left || node.x > left.x) left = node
      } else if (!right || node.x < right.x) {
        right = node
      }
    }
    const node = left || right
    if (node) return { tag: node.tag, line: node.line }
    const box = page.boxes[best]
    return { tag: box.tag, line: box.line }
  }

  let nearest = null
  let distance = Infinity
  for (const node of page.nodes) {
    const d = distanceToRect(x, y, node.x, node.top, node.x + node.width, node.bottom)
    if (d < distance) {
      distance = d
      nearest = node
    }
  }
  for (const box of page.boxes) {
    const d = distanceToRect(x, y, box.left, box.top, box.left + box.width, box.top + box.height)
    if (d < distance) {
      distance = d
      nearest = box
    }
  }
  return nearest && { tag: nearest.tag, line: nearest.line }
}

/**
 * The source line that made a place in the PDF.
 *
 * @param {string} pdfPath The PDF in the build folder.
 * @param {{page: number, x: number, y: number}} position
 * @returns {Promise<{file: string, line: number} | null>} null when the page
 *   has nothing SyncTeX recorded or the PDF has no SyncTeX file. A click in the reference list answers with
 *   its entry in the .bib (see below) rather than the build folder's .bbl.
 */
export const pdfToSource = async (pdfPath, { page, x, y }) => {
  const data = await readSynctex(pdfPath).catch(noSynctex(null))
  if (!data) return null
  const found = lookupPoint(data.pages[page], x, y)
  if (!found) return null
  const file = data.files.get(found.tag)
  if (!file) return null
  if (/\.bbl$/i.test(file)) {
    const entry = await bibSource(pdfPath, data, file, found.line).catch(() => null)
    if (entry) return entry
  }
  return { file, line: found.line }
}

// ---------------------------------------------------------------------------
// The bibliography: from the .bbl to the .bib
//
// The reference list is typeset from the .bbl that BibTeX or biber wrote into
// the build folder, so SyncTeX names a line of that file. The writer's text
// is the entry in their .bib, which is where a click there goes.

/**
 * The key of the bibliography entry a line of a .bbl belongs to: the nearest
 * `\bibitem[…]{key}` (BibTeX) or `\entry{key}{type}` (biblatex) at or above it.
 * @returns {string | null}
 */
export const bblKeyAt = (bblText, line) => {
  const lines = bblText.split('\n')
  const ENTRY = /\\(?:bibitem\s*(?:\[(?:[^[\]]|\[[^\]]*\])*\])?\s*\{([^}]+)\}|entry\s*\{([^}]+)\}\s*\{)/
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    // Past a biblatex entry's \endentry, the line is in none (a BibTeX
    // entry runs on to the next \bibitem); so is a line above the first.
    if (i < line - 1 && /^\s*\\endentry\b/.test(lines[i])) return null
    const m = ENTRY.exec(lines[i])
    if (m) return (m[1] || m[2]).trim()
  }
  return null
}

/**
 * The .bib files a build used, as absolute paths: from `\bibdata{…}` in the
 * .aux (BibTeX) or the data sources in the .bcf (biber), resolved against the
 * root document's folder, where latexmk runs.
 */
export const bibFiles = async (pdfPath, rootDir) => {
  const base = pdfPath.replace(/\.pdf$/i, '')
  const names = []
  const aux = await fs.readFile(`${base}.aux`, 'utf8').catch(() => '')
  for (const m of aux.matchAll(/\\bibdata\{([^}]*)\}/g)) names.push(...m[1].split(','))
  const bcf = await fs.readFile(`${base}.bcf`, 'utf8').catch(() => '')
  for (const m of bcf.matchAll(/<bcf:datasource[^>]*>([^<]+)<\/bcf:datasource>/g)) names.push(m[1])
  const found = []
  for (const raw of names) {
    const name = raw.trim()
    if (!name) continue
    const file = /\.bib$/i.test(name) ? name : `${name}.bib`
    for (const dir of [rootDir, path.dirname(pdfPath)]) {
      const full = path.resolve(dir, file)
      if (await fs.access(full).then(() => true, () => false)) {
        if (!found.includes(full)) found.push(full)
        break
      }
    }
  }
  return found
}

/** The line (1-based) where an entry opens in a .bib (`@article{key,`), or 0. */
export const bibEntryLine = (bibText, key) => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`@\\s*[a-z]+\\s*[{(]\\s*${escaped}\\s*,`, 'i')
  const m = re.exec(bibText)
  if (!m) return 0
  let line = 1
  for (let i = 0; i < m.index; i++) if (bibText.charCodeAt(i) === 10) line++
  return line
}

// The .bib entry of a click in the reference list, or null.
const bibSource = async (pdfPath, data, bblFile, line) => {
  const key = bblKeyAt(await fs.readFile(bblFile, 'utf8'), line)
  if (!key) return null
  // The root document is the first input SyncTeX lists, the job's own file.
  const root = [...data.files.values()].find((f) => /\.tex$/i.test(f))
  if (!root) return null
  for (const bib of await bibFiles(pdfPath, path.dirname(root))) {
    const at = bibEntryLine(await fs.readFile(bib, 'utf8'), key)
    if (at) return { file: bib, line: at }
  }
  return null
}

/**
 * The printed lines a source line went into: the pure part of `sourceToPdf`.
 *
 * A line's material is spread over the hboxes of the printed lines it made,
 * each node carrying the line it came from; the hboxes holding a node of the
 * line (or themselves made at the line) are its boxes. When nothing came from
 * the line itself (a blank line, `\centering`), the nearest line after it that
 * made something answers, else the nearest before.
 *
 * @returns {Array<{page, x, y, width, height}>} In page order, top to bottom.
 */
export const lookupLine = (pages, tag, line) => {
  // Every line of this file that made something, with the hboxes it is in.
  const byLine = new Map()
  const add = (lineNo, page, box) => {
    let set = byLine.get(lineNo)
    if (!set) byLine.set(lineNo, (set = new Map()))
    set.set(`${page}:${box}`, { page, box })
  }
  pages.forEach((page, number) => {
    if (!page) return
    page.boxes.forEach((box, index) => {
      // An empty box (hyperref leaves them at \begin{document} on later pages) shows nothing.
      if (box.tag === tag && box.width > 0) add(box.line, number, index)
    })
    for (const node of page.nodes) {
      if (node.tag !== tag) continue
      if (node.box !== -1) add(node.line, number, node.box)
      else add(node.line, number, { left: node.x, top: node.top, width: node.width, height: node.bottom - node.top })
    }
  })
  if (!byLine.size) return []

  let chosen = byLine.get(line)
  if (!chosen) {
    const lines = [...byLine.keys()].sort((a, b) => a - b)
    const after = lines.find((l) => l > line)
    const before = lines.filter((l) => l < line).pop()
    chosen = byLine.get(after !== undefined ? after : before)
  }

  const boxes = []
  for (const { page, box } of chosen.values()) {
    const b = typeof box === 'number' ? pages[page].boxes[box] : box
    boxes.push({ page, x: b.left, y: b.top, width: b.width, height: b.height })
  }
  // Keep the outermost boxes: a box inside another of the same line adds nothing.
  const outer = boxes.filter(
    (b) =>
      !boxes.some(
        (o) =>
          o !== b &&
          o.page === b.page &&
          o.x <= b.x &&
          o.y <= b.y &&
          o.x + o.width >= b.x + b.width &&
          o.y + o.height >= b.y + b.height &&
          (o.width > b.width || o.height > b.height)
      )
  )
  outer.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  return outer
}

/**
 * Where a source line went in the PDF.
 *
 * @param {string} pdfPath The PDF in the build folder.
 * @param {{file: string, line: number}} source
 * @returns {Promise<Array<{page, x, y, width, height}>>} Empty when the file
 *   made nothing in the PDF or the PDF has no SyncTeX file.
 */
export const sourceToPdf = async (pdfPath, { file, line }) => {
  const data = await readSynctex(pdfPath).catch(noSynctex(null))
  if (!data) return []
  const wanted = path.normalize(file)
  for (const [tag, input] of data.files) {
    if (input === wanted) return lookupLine(data.pages, tag, line)
  }
  return []
}
