// The words of a PDF page, with the position of every character boundary.
//
// pdf.js's text content gives runs of text and the width of each run, which
// places a click to the run but not to the character: the text layer lays
// the run out again in a stand-in font, several characters off by the middle
// of a line. So the words here are read from the page's operator list
// instead, where every glyph comes with its advance width, and placed the way
// pdf.js's own canvas places them (see `showText` in pdf.js's canvas.js).
//
// Everything is pure and runs in plain node (the accuracy harness runs it on
// real PDFs): the caller passes pdf.js's `OPS` table and a font lookup.
//
// Positions out of this module are in the SyncTeX frame: PDF points from the
// top-left corner of the page's media box, y downward (see synctex.js).

const IDENTITY = [1, 0, 0, 1, 0, 0]

const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5]
]

const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

// Ligatures as the characters they stand for, so that "ﬁnd" reads "find".
const LIGATURES = /[ﬀ-ﬆ]/g
const expandLigatures = (text) => text.replace(LIGATURES, (lig) => lig.normalize('NFKC'))

/**
 * The glyphs a page shows, in the order its content draws them.
 *
 * @param {{fnArray: number[], argsArray: any[]}} operatorList From `page.getOperatorList()`.
 * @param {object} OPS pdf.js's operator table.
 * @param {(name: string) => {fontMatrix?: number[], vertical?: boolean} | null} fontOf
 *   The font object of a loaded font name (`page.commonObjs.get(name)`).
 * @returns {Array<{text: string, x: number, y: number, advance: number, size: number, inForm: boolean}>}
 *   In PDF user space (y upward): the glyph's origin on its baseline, its
 *   advance along x, and its font size in user space. `inForm` marks glyphs
 *   drawn by a form XObject (text inside an included PDF figure).
 */
export const pageGlyphs = (operatorList, OPS, fontOf) => {
  const glyphs = []
  const stack = []
  let ctm = IDENTITY
  let formDepth = 0
  const text = {
    matrix: IDENTITY,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
    leading: 0,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    rise: 0,
    font: null,
    fontMatrix: [0.001, 0, 0, 0.001, 0, 0],
    size: 0,
    direction: 1
  }
  const states = []

  const moveText = (x, y) => {
    text.x = text.lineX += x
    text.y = text.lineY += y
  }

  const show = (items) => {
    if (!text.size) return
    const vertical = Boolean(text.font && text.font.vertical)
    if (vertical) return // TeX does not write vertical text; nothing here to click on
    const spacingDir = -1
    const advanceScale = text.size * text.fontMatrix[0]
    const hScale = text.hScale * text.direction
    // Glyph space to user space at the start of this run.
    const toUser = multiply(ctm, text.matrix)
    let x = 0
    for (const item of items) {
      if (typeof item === 'number') {
        x += (spacingDir * item * text.size) / 1000
        continue
      }
      const spacing = (item.isSpace ? text.wordSpacing : 0) + text.charSpacing
      const width = item.width * advanceScale + spacing * text.direction
      const start = apply(toUser, text.x + x * hScale, text.y + text.rise)
      const end = apply(toUser, text.x + (x + width) * hScale, text.y + text.rise)
      const top = apply(toUser, text.x + x * hScale, text.y + text.rise + text.size)
      glyphs.push({
        text: expandLigatures(item.unicode || ''),
        isSpace: Boolean(item.isSpace),
        x: start[0],
        y: start[1],
        advance: end[0] - start[0],
        size: Math.hypot(top[0] - start[0], top[1] - start[1]),
        inForm: formDepth > 0
      })
      x += width
    }
    text.x += x * hScale
  }

  const { fnArray, argsArray } = operatorList
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i]
    switch (fn) {
      case OPS.save:
        stack.push(ctm)
        states.push({ ...text })
        break
      case OPS.restore:
        if (stack.length) ctm = stack.pop()
        if (states.length) Object.assign(text, states.pop())
        break
      case OPS.transform:
        ctm = multiply(ctm, args)
        break
      case OPS.paintFormXObjectBegin:
        stack.push(ctm)
        states.push({ ...text })
        if (args[0]) ctm = multiply(ctm, args[0])
        formDepth++
        break
      case OPS.paintFormXObjectEnd:
        if (stack.length) ctm = stack.pop()
        if (states.length) Object.assign(text, states.pop())
        formDepth = Math.max(0, formDepth - 1)
        break
      case OPS.beginText:
        text.matrix = IDENTITY
        text.x = text.lineX = 0
        text.y = text.lineY = 0
        break
      case OPS.setFont: {
        const font = fontOf(args[0])
        let size = args[1]
        text.direction = size < 0 ? -1 : 1
        size = Math.abs(size)
        text.font = font
        text.fontMatrix = (font && font.fontMatrix) || [0.001, 0, 0, 0.001, 0, 0]
        text.size = size
        break
      }
      case OPS.setCharSpacing:
        text.charSpacing = args[0]
        break
      case OPS.setWordSpacing:
        text.wordSpacing = args[0]
        break
      case OPS.setHScale:
        text.hScale = args[0] / 100
        break
      case OPS.setLeading:
        text.leading = -args[0]
        break
      case OPS.setTextRise:
        text.rise = args[0]
        break
      case OPS.moveText:
        moveText(args[0], args[1])
        break
      case OPS.setLeadingMoveText:
        text.leading = args[1]
        moveText(args[0], args[1])
        break
      case OPS.setTextMatrix:
        text.matrix = Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? Array.from(args[0]) : args
        text.x = text.lineX = 0
        text.y = text.lineY = 0
        break
      case OPS.nextLine:
        moveText(0, text.leading)
        break
      case OPS.showText:
      case OPS.showSpacedText:
        show(args[0])
        break
      case OPS.nextLineShowText:
        moveText(0, text.leading)
        show(args[0])
        break
      case OPS.nextLineSetSpacingShowText:
        text.wordSpacing = args[0]
        text.charSpacing = args[1]
        moveText(0, text.leading)
        show(args[2])
        break
    }
  }
  return glyphs
}

/**
 * The height of the page's media box, which turns PDF user space (y upward
 * from the media box's bottom) into the SyncTeX frame (y downward from its
 * top).
 *
 * pdf.js gives the page's view (its crop box) and not the media box. TeX
 * writes a media box from (0, 0), and the crop boxes that classes set (the
 * Copernicus journals trim 3 mm all round) are centred on it, so the media
 * box's height is the crop box's top plus its bottom margin. A crop box set
 * off-centre would put every position off by the difference.
 *
 * @param {number[]} view `page.view`: [x1, y1, x2, y2] in user space.
 */
export const mediaHeight = (view) => view[1] + view[3]

// A gap wider than this share of the font size between two glyphs is a word
// space (TeX's spaces are a quarter to a third of an em, its kerns inside a
// word under a tenth).
const SPACE_GAP = 0.12

/**
 * The words of a page, in drawing order (which is reading order for TeX's
 * output: column by column, line by line, footnotes after the text).
 *
 * A word is a run of glyphs with no space between them; a superscript or
 * subscript right against a glyph stays in its word. Words are not joined
 * across lines: a word hyphenated at a line end is two words here, the
 * first ending in "-", and the matching in syncMatch.js reads it whole.
 *
 * @param {object[]} glyphs From `pageGlyphs`.
 * @param {number} height The media box's height (`mediaHeight`).
 * @returns {Array<{text: string, x: number, y: number, width: number, height: number,
 *   baseline: number, edges: number[], inForm: boolean}>}
 *   In the SyncTeX frame; `edges[i]` is the x of the boundary before the
 *   word's character i (so `edges` has one more entry than `text` has
 *   characters, the last being the word's right end).
 */
export const pageWords = (glyphs, height) => {
  const words = []
  let word = null
  let last = null

  const finish = () => {
    if (word && word.text) {
      const ascent = 0.75 * word.size
      const descent = 0.25 * word.size
      words.push({
        text: word.text,
        x: word.edges[0],
        y: height - word.baseline - ascent,
        width: word.edges[word.edges.length - 1] - word.edges[0],
        height: ascent + descent + (word.top - word.baseline),
        baseline: height - word.baseline,
        edges: word.edges,
        inForm: word.inForm
      })
    }
    word = null
  }

  for (const glyph of glyphs) {
    const isBlank = !glyph.text || /^\s+$/.test(glyph.text)
    if (isBlank && !glyph.text) {
      // A glyph that maps to no character: it takes room but adds nothing.
      last = glyph
      continue
    }
    if (isBlank) {
      finish()
      last = glyph
      continue
    }
    if (word && last) {
      const size = Math.max(Math.min(glyph.size, last.size), 1e-6)
      const lastEnd = last.x + last.advance
      const gap = glyph.x - lastEnd
      const rise = Math.abs(glyph.y - last.y)
      const newLine = rise > 1.2 * Math.max(glyph.size, last.size) || glyph.x < lastEnd - 0.3 * size
      if (newLine || gap > SPACE_GAP * size) finish()
    }
    const chars = [...glyph.text]
    if (!word) {
      word = { text: '', edges: [glyph.x], baseline: glyph.y, top: glyph.y, size: glyph.size, inForm: glyph.inForm }
    }
    // A glyph standing for several characters shares its advance among them.
    const step = glyph.advance / chars.length
    chars.forEach((ch, k) => {
      word.text += ch
      word.edges.push(glyph.x + step * (k + 1))
    })
    // The word's first glyph sets its line; superscripts only raise its top.
    word.top = Math.max(word.top, glyph.y)
    word.size = Math.max(word.size, glyph.size)
    last = glyph
  }
  finish()
  return words
}

/**
 * The word and character boundary nearest a point.
 *
 * @returns {{index: number, offset: number} | null} The word's index and
 *   the boundary's index in its text (0 … length), or null when no word is
 *   within `reach` points.
 */
export const wordAt = (words, x, y, reach = 12) => {
  let best = -1
  let distance = Infinity
  words.forEach((word, index) => {
    const dx = x < word.x ? word.x - x : x > word.x + word.width ? x - word.x - word.width : 0
    const dy = y < word.y ? word.y - y : y > word.y + word.height ? y - word.y - word.height : 0
    // Being on the word's line counts far more than being beside it.
    const d = dx + 4 * dy
    if (d < distance) {
      distance = d
      best = index
    }
  })
  if (best === -1 || distance > reach) return null
  const { edges } = words[best]
  let offset = 0
  for (let i = 1; i < edges.length; i++) {
    if (Math.abs(edges[i] - x) < Math.abs(edges[offset] - x)) offset = i
  }
  return { index: best, offset }
}

/** How many words on each side a click context carries. */
export const CONTEXT_WORDS = 15

/**
 * The click context (see the contract in docs/dev/NEW_EDITOR.md) of a word.
 * @returns {{word: string, offset: number, before: string[], after: string[]}}
 */
export const contextOf = (words, index, offset, reach = CONTEXT_WORDS) => ({
  word: words[index].text,
  offset,
  before: words.slice(Math.max(0, index - reach), index).map((w) => w.text),
  after: words.slice(index + 1, index + 1 + reach).map((w) => w.text)
})
