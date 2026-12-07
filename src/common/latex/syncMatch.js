// The second stage of LaTeX sync: from the paragraph SyncTeX names to the
// character, in both directions.
//
// SyncTeX says which source line made a place in the PDF, and a paragraph is
// written on one line. To find the character, the words around the click are
// looked for in the source near that line. Both sides are first reduced to
// the same form ("folded"): letters and digits, lowercase and without
// accents, with every run of anything else (spaces, punctuation, TeX's
// commands and braces) read as one space. Source `\emph{non}-linear` and the
// PDF's "non-linear" both read "non linear".
//
// What the PDF prints that the source does not spell out (a citation's
// "Schertzer and Lovejoy (1985)", an equation's "(3)", a section's number) is
// a placeholder in the folded source, which may stand for any run of PDF
// text. Clicking on such text lands on the command that made it: a citation
// on its key, an equation number on its environment, and so on (`TARGETS`).
//
// The folded click context is then aligned with the folded source by a local
// alignment with affine gaps (Smith-Waterman-Gotoh) at the level of single
// characters. Characters rather than words because the two sides break words
// differently: a word hyphenated at a line end is two words in the PDF, math
// is spaced by TeX and not by the source, a superscript sticks to its base.
//
// This module is used by the main process, the renderer and the tests, so it
// must not import anything.

/** Stands, in folded text, for text one side prints and the other does not spell out. */
export const PLACEHOLDER = '\u0001'

// ---------------------------------------------------------------------------
// Folding characters

const LETTER = /[\p{L}\p{N}]/u
const MARKS = /\p{M}/gu
const foldCache = new Map()
// Symbols fonts print for letters: Computer Modern's \Delta and \Omega come
// out of pdf.js as the increment and ohm signs, which are not letters.
const LETTER_LIKE = new Map([
  ['\u2206', 'δ'],
  ['\u2126', 'ω']
])

/** A character as folded text has it: lowercase, without accents; '' if not a letter or digit. */
export const foldChar = (ch) => {
  let folded = foldCache.get(ch)
  if (folded === undefined) folded = LETTER_LIKE.get(ch)
  if (folded === undefined) {
    folded = LETTER.test(ch) ? ch.normalize('NFKD').replace(MARKS, '').toLowerCase() : ''
    // A letter that decomposes to nothing left (rare) keeps its lowercase self.
    if (LETTER.test(ch) && !folded) folded = ch.toLowerCase()
    foldCache.set(ch, folded)
  }
  return folded
}

/**
 * Fold plain text (the PDF's words).
 * @returns {{folded: string, origin: number[]}} `origin[i]` is the index in
 *   `text` of the character `folded[i]` came from.
 */
export const foldPlain = (text) => {
  const origin = []
  let gap = false
  // An array of pieces, not a growing string (see foldLatex).
  const out = []
  let last = ''
  const push = (piece, at) => {
    out.push(piece)
    last = piece
    origin.push(at)
  }
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)
    const ch = String.fromCodePoint(cp)
    const width = ch.length
    if (ch === PLACEHOLDER) {
      if (out.length && last !== ' ') push(' ', i)
      push(PLACEHOLDER, i)
      gap = true
    } else {
      const f = foldChar(ch)
      if (!f) {
        gap = true
      } else {
        if (gap && out.length && last !== ' ') push(' ', i)
        gap = false
        for (const piece of f) push(piece, i)
      }
    }
    i += width
  }
  return { folded: out.join(''), origin }
}

// ---------------------------------------------------------------------------
// Folding LaTeX source

// Commands whose arguments print nothing (or nothing the reader clicks on).
// The number is how many mandatory arguments to skip; optional ones are
// always skipped.
const SILENT = {
  label: 1,
  includegraphics: 1,
  input: 1,
  include: 1,
  usepackage: 1,
  RequirePackage: 1,
  documentclass: 1,
  bibliography: 1,
  bibliographystyle: 1,
  addbibresource: 1,
  nocite: 1,
  vspace: 1,
  hspace: 1,
  vskip: 0,
  hskip: 0,
  setlength: 2,
  addtolength: 2,
  setcounter: 2,
  addtocounter: 2,
  stepcounter: 1,
  refstepcounter: 1,
  newcommand: 2,
  renewcommand: 2,
  providecommand: 2,
  DeclareMathOperator: 2,
  newenvironment: 3,
  renewenvironment: 3,
  newtheorem: 2,
  newcounter: 1,
  def: 0,
  let: 0,
  pagestyle: 1,
  thispagestyle: 1,
  pagenumbering: 1,
  graphicspath: 1,
  hypersetup: 1,
  definecolor: 3,
  color: 1,
  captionsetup: 1,
  linespread: 1,
  fontsize: 2,
  selectfont: 0,
  phantom: 1,
  hphantom: 1,
  vphantom: 1,
  rule: 2,
  raisebox: 1,
  resizebox: 2,
  scalebox: 1,
  put: 0,
  url: 0,
  href: 1,
  hyperref: 0,
  hyperlink: 1,
  hypertarget: 1,
  extrafloats: 1,
  geometry: 1,
  setcitestyle: 1,
  bibpunct: 0,
  tag: 0,
  nonumber: 0,
  notag: 0,
  centering: 0,
  raggedright: 0,
  raggedleft: 0,
  noindent: 0,
  newpage: 0,
  clearpage: 0,
  cleardoublepage: 0,
  pagebreak: 0,
  linebreak: 0,
  nolinebreak: 0,
  maketitle: 0,
  tableofcontents: 0,
  listoffigures: 0,
  listoftables: 0,
  appendix: 0,
  small: 0,
  footnotesize: 0,
  scriptsize: 0,
  tiny: 0,
  large: 0,
  Large: 0,
  LARGE: 0,
  huge: 0,
  Huge: 0,
  normalsize: 0,
  bfseries: 0,
  itshape: 0,
  ttfamily: 0,
  rmfamily: 0,
  sffamily: 0,
  scshape: 0,
  upshape: 0,
  mdseries: 0,
  em: 0,
  bf: 0,
  it: 0,
  rm: 0,
  tt: 0,
  sf: 0,
  left: 0,
  right: 0,
  big: 0,
  Big: 0,
  bigg: 0,
  Bigg: 0,
  bigl: 0,
  bigr: 0,
  Bigl: 0,
  Bigr: 0,
  biggl: 0,
  biggr: 0,
  displaystyle: 0,
  textstyle: 0,
  scriptstyle: 0,
  limits: 0,
  nolimits: 0,
  quad: 0,
  qquad: 0,
  hfill: 0,
  vfill: 0,
  smallskip: 0,
  medskip: 0,
  bigskip: 0,
  par: 0,
  indent: 0,
  protect: 0,
  relax: 0,
  null: 0,
  ignorespaces: 0,
  allowbreak: 0,
  sloppy: 0,
  fussy: 0,
  frenchspacing: 0,
  nonfrenchspacing: 0,
  onecolumn: 0,
  twocolumn: 0,
  boldmath: 0,
  unboldmath: 0,
  mathstrut: 0,
  strut: 0,
  hline: 0,
  toprule: 0,
  midrule: 0,
  bottomrule: 0,
  cline: 1,
  cmidrule: 1,
  multicolumn: 2,
  multirow: 2,
  arraystretch: 0,
  tabcolsep: 0,
  textwidth: 0,
  linewidth: 0,
  columnwidth: 0,
  textheight: 0,
  paperwidth: 0,
  baselineskip: 0,
  parindent: 0,
  parskip: 0,
  runningtitle: 1,
  runningauthor: 1,
  received: 1,
  pubdiscuss: 1,
  revised: 1,
  accepted: 1,
  published: 1,
  firstpage: 1
}
// Of these, the arguments that print text after all (`\href{url}{text}`
// prints its second, `\multicolumn{n}{spec}{text}` its third).
const LAST_ARG_PRINTS = new Set(['href', 'multicolumn', 'multirow', 'raisebox', 'resizebox', 'scalebox', 'hyperlink', 'hypertarget'])

// Commands that print text the source does not spell out, and what a click
// on that text lands on.
const CITE = /^(?:[cC]ite\w*|[pP]arencite|[tT]extcite|[aA]utocite|[fF]ootcite|[sS]martcite|citet|citep|citealt|citealp|citeauthor|citeyear|citeyearpar|citenum)$/
const REF = /^(?:ref|eqref|autoref|cref|Cref|pageref|nameref|vref|Vref|labelcref|subref)$/
const GENERATED = new Set(['today', 'thepage', 'pageref', 'item', 'bibitem'])
const SECTIONING = new Set(['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'])
// The title block's commands: \maketitle prints their arguments, which may
// be given in the preamble. How many arguments print (Copernicus's
// \Author[1]{Given}{Surname} has two); optional ones (an affiliation's
// number) do not.
const TITLE_ARGS = {
  title: 1,
  subtitle: 1,
  author: 1,
  date: 1,
  Author: 2,
  affil: 1,
  affiliation: 1,
  address: 1,
  institute: 1,
  correspondence: 1
}
// Commands that print exactly their name.
const NAMED = { LaTeX: 'latex', TeX: 'tex', LaTeXe: 'latex2e', BibTeX: 'bibtex', ss: 'ss', SS: 'ss', o: 'o', O: 'o', aa: 'a', AA: 'a', ae: 'ae', AE: 'ae', oe: 'oe', OE: 'oe', l: 'l', L: 'l', i: 'i', j: 'j', dh: 'd', DH: 'd', th: 'th', TH: 'th' }
// Math operators printed as their names.
const OPERATOR_NAMES = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'coth', 'log', 'ln', 'lg', 'exp', 'max', 'min', 'sup', 'inf', 'lim', 'liminf', 'limsup', 'det', 'dim', 'ker', 'arg', 'deg', 'gcd', 'hom', 'Pr'])
// Accent commands named by a letter: `\c{c}`, `\v s`.
const LETTER_ACCENTS = new Set(['c', 'v', 'u', 'H', 'd', 'b', 't', 'r', 'k'])
const GREEK = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ϵ',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'ϕ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  ell: 'ℓ',
  hbar: 'ℏ',
  imath: 'ı',
  jmath: 'ȷ',
  aleph: 'ℵ'
}
// Environments whose mandatory arguments print nothing, and how many.
const ENV_ARGS = { tabular: 1, 'tabular*': 2, tabularx: 2, tabulary: 2, array: 1, longtable: 1, minipage: 1, thebibliography: 1, multicols: 1, wrapfigure: 2, wraptable: 2, subfigure: 1, list: 2 }
// Display math, numbered or not.
const MATH_ENVS = /^(?:equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|dmath|split|aligned|gathered|cases|subequations)\*?$/
const NUMBERED_MATH = /^(?:equation|align|alignat|gather|multline|flalign|eqnarray|dmath)$/
// Environments whose content is shown as written, or not at all.
const VERBATIM_ENVS = /^(?:verbatim\*?|lstlisting|minted|Verbatim)$/
const HIDDEN_ENVS = /^(?:comment)$/

// What a click on generated text lands on, by placeholder kind.
//   cite        the key the clicked words name (else the first key)
//   ref         the reference's key
//   eqnum       the \begin of the equation's environment
//   footnote    the \footnote command
//   section     the sectioning command (its number)
//   caption     the \caption command (its "Figure 3:")
//   item        the \item command (its number or bullet)
//   generated   the command
export const TARGETS = ['cite', 'ref', 'eqnum', 'footnote', 'section', 'caption', 'item', 'generated']

const isLetter = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'

/**
 * Fold LaTeX source to what its PDF prints.
 *
 * @param {string} text A whole `.tex` (or `.bib`, `.bbl`) file.
 * @returns {{
 *   folded: string,          letters, digits, ' ' and PLACEHOLDER
 *   origin: number[],        index in `text` each folded character came from
 *   originEnd: number[],     index after the source characters it came from
 *   placeholders: Map<number, object>,   folded index → { kind, start, end, keys?, target }
 *   spans: object[]          { kind: 'math'|'display'|'caption'|'footnote'|'heading'|'graphic'|'env', start, end, name? }
 * }}
 */
export const foldLatex = (text) => {
  // Built as an array of pieces: reading the last character of a string grown
  // with += makes V8 flatten it each time, which made the fold quadratic.
  const out = []
  let last = ''
  const origin = []
  const originEnd = []
  const placeholders = new Map()
  const spans = []
  let gap = false

  const sep = (at) => {
    if (out.length && last !== ' ') {
      out.push(' ')
      last = ' '
      origin.push(at)
      originEnd.push(at)
    }
    gap = false
  }
  const emit = (ch, start, end) => {
    const f = foldChar(ch)
    if (!f) {
      gap = true
      return
    }
    if (gap) sep(start)
    for (const piece of f) {
      out.push(piece)
      last = piece
      origin.push(start)
      originEnd.push(end)
    }
  }
  const emitWord = (word, start, end) => {
    for (const ch of word) emit(ch, start, end)
  }
  const placeholder = (info) => {
    sep(info.start)
    placeholders.set(out.length, info)
    out.push(PLACEHOLDER)
    last = PLACEHOLDER
    origin.push(info.start)
    originEnd.push(info.end)
    gap = true
  }

  // Skip spaces (and, after a control word, at most one line end).
  const skipSpaces = (i) => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++
    if (text[i] === '\n') {
      let j = i + 1
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++
      if (text[j] !== '\n') i = j
    }
    return i
  }
  // The end (index after the closer) of a group opening at `i` with `open`.
  const groupEnd = (i, open = '{', close = '}') => {
    let depth = 0
    for (let k = i; k < text.length; k++) {
      const ch = text[k]
      if (ch === '\\') {
        k++
        continue
      }
      if (ch === '%') {
        while (k < text.length && text[k] !== '\n') k++
        continue
      }
      if (ch === open) depth++
      else if (ch === close) {
        depth--
        if (depth === 0) return k + 1
      }
    }
    return text.length
  }
  // Optional arguments `[...]` from `i` on (after spaces).
  const skipOptional = (i) => {
    let k = i
    for (;;) {
      let j = k
      while (j < text.length && isSpace(text[j])) j++
      if (text[j] !== '[') return k
      k = groupEnd(j, '[', ']')
    }
  }
  // The mandatory argument at `i` (after spaces): [start, end) including braces,
  // or a single token when not braced.
  const argument = (i) => {
    let j = i
    while (j < text.length && isSpace(text[j])) j++
    if (text[j] === '{') return [j, groupEnd(j)]
    if (text[j] === '\\') {
      let k = j + 1
      if (isLetter(text.charCodeAt(k))) while (k < text.length && isLetter(text.charCodeAt(k))) k++
      else k++
      return [j, k]
    }
    return [j, Math.min(j + 1, text.length)]
  }
  const argText = ([start, end]) => (text[start] === '{' ? text.slice(start + 1, end - 1) : text.slice(start, end))

  // Open environments and math, for numbering and spans.
  const envs = [] // { name, start, numbered, rowNumbered }
  let math = null // { start, display, closer, env }
  let preamble = /\\begin\s*\{document\}/.test(text)
  // The end of the title block arguments being read (see TITLE_ARGS), which
  // print even in the preamble, and the closing braces between them.
  let titleArgsEnd = -1
  const argBreaks = new Set()

  let i = 0
  while (i < text.length) {
    const ch = text[i]

    if (argBreaks.has(i)) {
      // The end of a title block argument, or an optional argument after it.
      if (text[i] === '}') sep(i)
      i++
      continue
    }

    if (ch === '%') {
      // A comment runs to the line end and takes the line end with it.
      let k = i
      while (k < text.length && text[k] !== '\n') k++
      i = k + 1
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++
      continue
    }

    if (ch === '\\') {
      const start = i
      const next = text[i + 1]
      if (next === undefined) {
        i++
        continue
      }
      if (!isLetter(text.charCodeAt(i + 1))) {
        // A control symbol.
        i += 2
        if (next === '\\') {
          // A line break; in numbered math it ends a numbered row.
          const env = envs[envs.length - 1]
          if (math && env && env.numbered && env.rowNumbered && env === math.env) {
            placeholder({ kind: 'eqnum', start, end: i, target: env.start })
          }
          if (env) env.rowNumbered = true
          i = skipOptional(i)
          sep(start)
        } else if (next === '(' || next === '[') {
          math = { start, display: next === '[', closer: next === '(' ? '\\)' : '\\]', env: null }
          sep(start)
        } else if ((next === ')' || next === ']') && math) {
          spans.push({ kind: math.display ? 'display' : 'math', start: math.start, end: i })
          math = null
          sep(start)
        } else if ("'`^\"~=.".includes(next)) {
          // An accent: the letter it goes on, read normally next. Braces are invisible.
        } else if (next === '-' || next === '/' || next === '@') {
          // A hyphenation point, italic correction or spacing hint: nothing.
        } else if (next === '&' || next === '%' || next === '$' || next === '#' || next === '_' || next === '{' || next === '}') {
          sep(start)
        } else {
          // \, \; \! \: \  and the like are spaces.
          sep(start)
        }
        continue
      }

      // A control word.
      let k = i + 1
      while (k < text.length && isLetter(text.charCodeAt(k))) k++
      let name = text.slice(i + 1, k)
      let star = false
      if (text[k] === '*') {
        star = true
        k++
      }
      const afterName = k
      k = skipSpaces(k)

      if (name === 'begin' || name === 'end') {
        const [aStart, aEnd] = argument(k)
        const env = argText([aStart, aEnd]).trim()
        i = aEnd
        if (name === 'begin') {
          if (env === 'document') preamble = false
          if (VERBATIM_ENVS.test(env) || HIDDEN_ENVS.test(env)) {
            const close = text.indexOf(`\\end{${env}}`, i)
            const stop = close === -1 ? text.length : close
            if (VERBATIM_ENVS.test(env)) {
              sep(i)
              for (let v = i; v < stop; v++) emit(text[v], v, v + 1)
            }
            i = stop
            continue
          }
          i = skipOptional(i)
          for (let n = ENV_ARGS[env] || 0; n > 0; n--) i = argument(i)[1]
          i = skipOptional(i)
          const record = { name: env, start, numbered: NUMBERED_MATH.test(env), rowNumbered: true }
          envs.push(record)
          if (MATH_ENVS.test(env) && !math) math = { start, display: true, closer: null, env: record }
          sep(start)
        } else {
          let record = null
          for (let e = envs.length - 1; e >= 0; e--) {
            if (envs[e].name === env) {
              record = envs.splice(e, 1)[0]
              break
            }
          }
          if (record && math && math.env === record) {
            if (record.numbered && record.rowNumbered) placeholder({ kind: 'eqnum', start, end: i, target: record.start })
            spans.push({ kind: 'display', start: math.start, end: i, name: env })
            math = null
          }
          if (record) spans.push({ kind: 'env', name: env, start: record.start, end: i })
          sep(start)
        }
        continue
      }

      if ((name === 'nonumber' || name === 'notag') && envs.length) envs[envs.length - 1].rowNumbered = false

      if (name in TITLE_ARGS) {
        // Read on into the arguments, a word break between each two.
        let end = skipOptional(k)
        const first = end
        for (let n = TITLE_ARGS[name]; n > 0; n--) {
          const [, aEnd] = argument(end)
          argBreaks.add(aEnd - 1)
          end = skipOptional(aEnd)
          // Optional arguments between them print nothing either.
          for (let o = aEnd; o < end; o++) argBreaks.add(o)
        }
        titleArgsEnd = end
        sep(start)
        i = first
        continue
      }

      if (CITE.test(name)) {
        let j = skipOptional(k)
        const [aStart, aEnd] = argument(j)
        const keys = []
        const body = argText([aStart, aEnd])
        const bodyStart = text[aStart] === '{' ? aStart + 1 : aStart
        for (const match of body.matchAll(/[^,\s]+/g)) {
          keys.push({ key: match[0], start: bodyStart + match.index, end: bodyStart + match.index + match[0].length })
        }
        placeholder({ kind: 'cite', start, end: aEnd, keys, target: keys.length ? keys[0].start : start })
        i = aEnd
        continue
      }
      if (REF.test(name)) {
        const [aStart, aEnd] = argument(skipOptional(k))
        placeholder({ kind: 'ref', start, end: aEnd, target: text[aStart] === '{' ? aStart + 1 : aStart })
        i = aEnd
        continue
      }
      if (name === 'footnote' || name === 'footnotetext' || name === 'thanks') {
        const j = skipOptional(k)
        const [aStart, aEnd] = argument(j)
        if (name !== 'footnotetext') placeholder({ kind: 'footnote', start, end: aEnd, target: start })
        spans.push({ kind: 'footnote', start, end: aEnd })
        sep(start)
        i = text[aStart] === '{' ? aStart + 1 : aStart
        continue
      }
      if (SECTIONING.has(name) || name === 'caption') {
        const j = skipOptional(k)
        const [aStart, aEnd] = argument(j)
        if (name === 'caption') placeholder({ kind: 'caption', start, end: aEnd, target: start })
        else if (!star) placeholder({ kind: 'section', start, end: aEnd, target: start })
        spans.push({ kind: name === 'caption' ? 'caption' : 'heading', start, end: aEnd, name })
        sep(start)
        i = text[aStart] === '{' ? aStart + 1 : aStart
        continue
      }
      if (name === 'item') {
        placeholder({ kind: 'item', start, end: afterName, target: start })
        // An `\item[label]` prints its label: read on into it.
        i = k
        if (text[i] === '[') i++
        continue
      }
      if (GENERATED.has(name)) {
        let end = afterName
        if (name === 'bibitem') end = argument(skipOptional(k))[1]
        placeholder({ kind: 'generated', start, end, target: start })
        i = name === 'bibitem' ? end : k
        continue
      }
      if (name === 'includegraphics') {
        const [, aEnd] = argument(skipOptional(k))
        spans.push({ kind: 'graphic', start, end: aEnd })
        sep(start)
        i = aEnd
        continue
      }
      if (name === 'url' || name === 'path') {
        // The address is printed as written.
        const [aStart, aEnd] = argument(k)
        sep(start)
        for (let v = aStart + 1; v < aEnd - 1; v++) emit(text[v], v, v + 1)
        sep(aEnd)
        i = aEnd
        continue
      }
      if (name in SILENT) {
        let j = skipOptional(k)
        const count = SILENT[name]
        for (let n = 0; n < count; n++) {
          if (n === count - 1 && LAST_ARG_PRINTS.has(name)) break
          j = skipOptional(argument(j)[1])
        }
        if (name === 'newcommand' || name === 'renewcommand' || name === 'providecommand' || name === 'def') {
          // The definition's body prints nothing here.
          if (name === 'def') {
            while (j < text.length && text[j] !== '{') j++
            j = groupEnd(j)
          }
        }
        // Spaces after a control word are TeX's to drop; a silent command
        // between two words is still between two words.
        if (count === 0 && j === k && afterName < k) gap = true
        else if (j > k) gap = true
        i = count === 0 ? k : j
        if (count === 0 && afterName < k) sep(afterName)
        continue
      }
      if (name in NAMED) {
        emitWord(NAMED[name], start, afterName)
        i = k
        continue
      }
      if (name in GREEK) {
        emit(GREEK[name], start, afterName)
        i = math ? k : afterName
        continue
      }
      if (math && OPERATOR_NAMES.has(name)) {
        sep(start)
        emitWord(name, start, afterName)
        gap = true
        i = k
        continue
      }
      if (LETTER_ACCENTS.has(name) && !math) {
        // `\c{c}`, `\v s`: the letter is read normally next.
        i = k
        continue
      }
      // Any other command prints its arguments (`\emph{word}`), or nothing,
      // or something of its own: in math a symbol. Its optional arguments
      // print nothing.
      if (math) gap = true
      else if (afterName < k) gap = true
      i = skipOptional(k)
      if (i === k && afterName < k && !math) {
        // `\foo bar`: TeX drops the space; the command stood between words.
        gap = true
      }
      continue
    }

    if (ch === '$') {
      const display = text[i + 1] === '$'
      if (math && math.closer === (display ? '$$' : '$')) {
        i += display ? 2 : 1
        spans.push({ kind: math.display ? 'display' : 'math', start: math.start, end: i })
        math = null
        sep(i)
        continue
      }
      if (!math) {
        math = { start: i, display, closer: display ? '$$' : '$', env: null }
        i += display ? 2 : 1
        sep(i)
        continue
      }
      i++
      continue
    }

    if (ch === '{' || ch === '}') {
      i++
      continue
    }
    if (math && (ch === '^' || ch === '_' || isSpace(ch))) {
      // Sub- and superscripts sit against their base; spaces in math print nothing.
      i++
      continue
    }
    if (ch === '~' || ch === '&') {
      sep(i)
      i++
      continue
    }
    if (preamble && i >= titleArgsEnd) {
      // Before \begin{document} only the arguments of commands like \title print.
      i++
      continue
    }

    const cp = text.codePointAt(i)
    const char = String.fromCodePoint(cp)
    emit(char, i, i + char.length)
    i += char.length
  }
  return { folded: out.join(''), origin, originEnd, placeholders, spans }
}

// ---------------------------------------------------------------------------
// Alignment

const MATCH = 2
const MATCH_SPACE = 1
const MISMATCH = -2
const PLACEHOLDER_SUB = -0.2
const GAP_OPEN = -3
const GAP_EXTEND = -0.5
const SPACE_GAP = -1
const ABSORB_OPEN = -0.3
const ABSORB_EXTEND = -0.05

const substitution = (a, b) => {
  // Generated text on both sides (a blog page's footnote number and the
  // note's reference) is the same thing.
  if (a === PLACEHOLDER && b === PLACEHOLDER) return MATCH
  if (a === PLACEHOLDER || b === PLACEHOLDER) return PLACEHOLDER_SUB
  if (a === b) return a === ' ' ? MATCH_SPACE : MATCH
  return MISMATCH
}

/** The score of `q` aligned with itself: the most any alignment of it can score. */
export const selfScore = (q) => {
  let score = 0
  for (const ch of q) score += ch === ' ' ? MATCH_SPACE : ch === PLACEHOLDER ? 0 : MATCH
  return score
}

/**
 * Local alignment of a short `q` inside `s[from, to)`, with affine gaps.
 *
 * A placeholder on either side absorbs any run of characters of the other
 * side cheaply: it is the printed citation, number or label the other side
 * does not spell out.
 *
 * @returns {{score: number, pairs: Map<number, {j: number, how: 'match'|'absorbed'}>, qStart, qEnd, sStart, sEnd} | null}
 *   `pairs` takes each aligned index of `q` to its index in `s`: matched
 *   (equal or not), or absorbed by the placeholder at `j`. Of equally good
 *   alignments the one ending in, or nearest, the range `prefer` ([from, to]
 *   of `s`) wins: of text a document repeats, the copy on the line SyncTeX
 *   names.
 */
export const align = (q, s, from = 0, to = s.length, prefer = null) => {
  // Distance from the preferred range of `s` (0 inside it).
  const away = (j) => (!prefer ? 0 : j < prefer[0] ? prefer[0] - j : j > prefer[1] ? j - prefer[1] : 0)
  const n = q.length
  const m = to - from
  if (!n || m <= 0) return null
  const width = m + 1
  // Scores of the previous and current rows for the three states:
  // M ends with q[i] against s[j]; X ends with q[i] against no s (s stays at j);
  // Y ends with s[j] against no q (q stays at i).
  let prevM = new Float64Array(width)
  let prevX = new Float64Array(width).fill(-Infinity)
  let prevY = new Float64Array(width).fill(-Infinity)
  let curM = new Float64Array(width)
  let curX = new Float64Array(width)
  let curY = new Float64Array(width)
  // Traceback, 2 bits for M (0 start, 1 M, 2 X, 3 Y), 1 bit for X (from M or X), 1 for Y.
  const back = new Uint8Array((n + 1) * width)
  let best = 0
  let bestI = -1
  let bestJ = -1

  for (let i = 1; i <= n; i++) {
    const qc = q[i - 1]
    curM[0] = 0
    curX[0] = -Infinity
    curY[0] = -Infinity
    for (let jj = 1; jj <= m; jj++) {
      const sc = s[from + jj - 1]
      // M
      let m0 = 0
      let from0 = 0
      if (prevM[jj - 1] > m0) {
        m0 = prevM[jj - 1]
        from0 = 1
      }
      if (prevX[jj - 1] > m0) {
        m0 = prevX[jj - 1]
        from0 = 2
      }
      if (prevY[jj - 1] > m0) {
        m0 = prevY[jj - 1]
        from0 = 3
      }
      const mScore = m0 + substitution(qc, sc)
      // X: q[i] unaligned, s stays at jj (the last s consumed is s[jj-1]).
      const absorbX = sc === PLACEHOLDER
      const openX = absorbX ? ABSORB_OPEN : qc === ' ' ? SPACE_GAP : GAP_OPEN
      const extX = absorbX ? ABSORB_EXTEND : qc === ' ' ? SPACE_GAP : GAP_EXTEND
      const xFromM = prevM[jj] + openX
      const xFromX = prevX[jj] + extX
      const xScore = xFromM >= xFromX ? xFromM : xFromX
      // Y: s[jj-1] unaligned, q stays at i (the last q consumed is q[i-1]).
      const absorbY = qc === PLACEHOLDER
      const openY = absorbY ? ABSORB_OPEN : sc === ' ' ? SPACE_GAP : GAP_OPEN
      const extY = absorbY ? ABSORB_EXTEND : sc === ' ' ? SPACE_GAP : GAP_EXTEND
      const yFromM = curM[jj - 1] + openY
      const yFromY = curY[jj - 1] + extY
      const yScore = yFromM >= yFromY ? yFromM : yFromY

      curM[jj] = mScore
      curX[jj] = xScore
      curY[jj] = yScore
      back[i * width + jj] = from0 | (xFromM >= xFromX ? 0 : 4) | (yFromM >= yFromY ? 0 : 8)
      if (
        mScore > best + 1e-9 ||
        (mScore > best - 1e-9 && bestJ !== -1 && away(from + jj) < away(from + bestJ))
      ) {
        best = mScore
        bestI = i
        bestJ = jj
      }
    }
    ;[prevM, curM] = [curM, prevM]
    ;[prevX, curX] = [curX, prevX]
    ;[prevY, curY] = [curY, prevY]
  }
  if (bestI === -1) return null

  // Trace back from the best cell.
  const pairs = new Map()
  let i = bestI
  let jj = bestJ
  let state = 1 // 1 M, 2 X, 3 Y
  let qStart = i - 1
  let sStart = from + jj - 1
  while (i > 0 && jj >= 0) {
    const cell = back[i * width + jj]
    if (state === 1) {
      pairs.set(i - 1, { j: from + jj - 1, how: q[i - 1] === PLACEHOLDER || s[from + jj - 1] === PLACEHOLDER ? 'absorbed' : 'match' })
      qStart = i - 1
      sStart = from + jj - 1
      const prev = cell & 3
      i--
      jj--
      if (prev === 0) break
      state = prev
    } else if (state === 2) {
      // q[i-1] against no s: absorbed by the placeholder at s[jj-1], if it is one.
      if (jj >= 1 && s[from + jj - 1] === PLACEHOLDER) pairs.set(i - 1, { j: from + jj - 1, how: 'absorbed' })
      qStart = i - 1
      state = cell & 4 ? 2 : 1
      i--
    } else {
      sStart = from + jj - 1
      state = cell & 8 ? 3 : 1
      jj--
    }
  }
  return { score: best, pairs, qStart, qEnd: bestI, sStart, sEnd: from + bestJ }
}

// ---------------------------------------------------------------------------
// Click context to source

// Line starts of a text, memoised for the last text seen.
let lastLines = { text: null, starts: null }
const lineStarts = (text) => {
  if (lastLines.text === text) return lastLines.starts
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  lastLines = { text, starts }
  return starts
}

// The folded form of a text, memoised for the last few texts seen (the
// editor's buffer, a .bib file).
const folds = []
export const foldedSource = (text) => {
  const found = folds.find((f) => f.text === text)
  if (found) return found.fold
  const fold = foldLatex(text)
  folds.unshift({ text, fold })
  if (folds.length > 3) folds.pop()
  return fold
}

/** `{ line, column }` (line 1-based, column 0-based) of an index in `text`. */
export const positionOf = (text, index) => {
  const starts = lineStarts(text)
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= index) lo = mid
    else hi = mid - 1
  }
  return { line: lo + 1, column: index - starts[lo] }
}

/** Index in `text` of a `{ line, column }`, clamped to the text. */
export const indexOf = (text, { line, column }) => {
  const starts = lineStarts(text)
  const l = Math.min(Math.max(line, 1), starts.length) - 1
  const lineEnd = l + 1 < starts.length ? starts[l + 1] - 1 : text.length
  return Math.min(starts[l] + Math.max(column, 0), lineEnd)
}

// First folded index whose origin is at or after `index`.
const foldedAt = (origin, index) => {
  let lo = 0
  let hi = origin.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (origin[mid] < index) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * The folded query of a click context: its words joined by spaces, and the
 * index in it of the character right after the clicked boundary (`caret`),
 * and the range of the clicked word.
 */
export const contextQuery = (context) => {
  const before = (context.before || []).join(' ')
  const head = before ? `${before} ` : ''
  const raw = `${head}${context.word} ${(context.after || []).join(' ')}`
  const { folded, origin } = foldPlain(raw)
  const wordStart = head.length
  const wordEnd = wordStart + context.word.length
  const boundary = wordStart + Math.max(0, Math.min(context.offset || 0, context.word.length))
  // The clicked word's folded characters.
  let first = -1
  let last = -1
  origin.forEach((o, k) => {
    if (folded[k] !== ' ' && o >= wordStart && o < wordEnd) {
      if (first === -1) first = k
      last = k
    }
  })
  // The caret: before the first folded character at or after the boundary,
  // within the word; at the word's end if the boundary is past its letters.
  // A word with no letters (a symbol: "−", "×") is an empty range where it
  // stands, between its neighbours.
  if (first === -1) {
    first = origin.findIndex((o, k) => o >= wordEnd && folded[k] !== ' ')
    if (first === -1) first = folded.length
    last = first - 1
    return { q: folded, caret: first, first, last }
  }
  let caret = last + 1
  for (let k = first; k <= last; k++) {
    if (origin[k] >= boundary) {
      caret = k
      break
    }
  }
  // A break inside the word (punctuation: "i.e.", "snake_case") is a space
  // standing where its next letter is. A boundary right before that letter
  // is before the letter, not after the one before the break.
  if (folded[caret] === ' ' && origin[caret] === boundary && caret < last) caret++
  return { q: folded, caret, first, last }
}

// Pick the cited key a click on a citation means: the key that contains the
// clicked word (an author's name, a year), else the first.
const citedKey = (info, clicked) => {
  const word = foldPlain(clicked).folded.replace(/ /g, '')
  if (word.length >= 3 || /^\d{4}/.test(word)) {
    const hit = info.keys.find((k) => foldPlain(k.key).folded.replace(/ /g, '').includes(word))
    if (hit) return hit.start
  }
  return info.target
}

// Windows of the folded source to search: the lines SyncTeX names and their
// neighbours, widened to a few thousand characters.
const WINDOW_LINES = 1
const MIN_WINDOW = 2400
const MAX_WINDOW = 12000

const windowAround = (text, fold, line) => {
  const starts = lineStarts(text)
  const l = Math.min(Math.max(line, 1), starts.length) - 1
  const startLine = Math.max(0, l - WINDOW_LINES)
  const endLine = Math.min(starts.length - 1, l + WINDOW_LINES)
  const startIndex = starts[startLine]
  const endIndex = endLine + 1 < starts.length ? starts[endLine + 1] : text.length
  let from = foldedAt(fold.origin, startIndex)
  let to = foldedAt(fold.origin, endIndex)
  if (to - from < MIN_WINDOW) {
    const grow = (MIN_WINDOW - (to - from)) / 2
    from = Math.max(0, Math.floor(from - grow))
    to = Math.min(fold.folded.length, Math.ceil(to + grow))
  }
  if (to - from > MAX_WINDOW) {
    const centre = foldedAt(fold.origin, starts[l])
    from = Math.max(from, centre - MAX_WINDOW / 2)
    to = Math.min(to, from + MAX_WINDOW)
  }
  return [from, to]
}

// Places in the whole folded source where the clicked word (or, if it is
// short, its longest neighbour) occurs, best first by how many of the other
// context words are near: for when the lines SyncTeX names do not hold the
// words (a title typeset by \maketitle, text a macro moved).
const CANDIDATES = 6
const candidateWindows = (fold, q, first, last) => {
  const words = q.split(' ').filter((w) => w && w !== PLACEHOLDER)
  const clicked = first === -1 ? '' : q.slice(first, last + 1)
  const probe = clicked.length >= 4 ? clicked : words.reduce((a, b) => (b.length > a.length ? b : a), clicked)
  if (!probe || probe.length < 2) return []
  const { folded } = fold
  const found = []
  for (let at = folded.indexOf(probe); at !== -1; at = folded.indexOf(probe, at + 1)) {
    const region = folded.slice(Math.max(0, at - 200), at + 200)
    let score = 0
    for (const w of words) if (w.length >= 3 && region.includes(w)) score++
    found.push({ at, score })
    if (found.length > 2000) break
  }
  found.sort((a, b) => b.score - a.score)
  return found.slice(0, CANDIDATES).map(({ at }) => [Math.max(0, at - 400), Math.min(folded.length, at + 400)])
}

// A .bib entry opening on this line: `@article{key,`. A click in the
// reference list lands there (synctex.js follows the .bbl to the .bib).
const BIB_ENTRY = /^[ \t]*@[ \t]*[A-Za-z]+[ \t]*[{(]/

// The folded range of the .bib entry opening at `line` (up to the next
// entry), or null when the line opens none.
const bibEntryRange = (text, fold, line) => {
  const starts = lineStarts(text)
  if (line < 1 || line > starts.length) return null
  const lineText = (l) => text.slice(starts[l - 1], l < starts.length ? starts[l] : text.length)
  if (!BIB_ENTRY.test(lineText(line))) return null
  let end = line + 1
  while (end <= starts.length && !BIB_ENTRY.test(lineText(end))) end++
  const endIndex = end <= starts.length ? starts[end - 1] : text.length
  return [foldedAt(fold.origin, starts[line - 1]), foldedAt(fold.origin, endIndex)]
}

// The places in folded[from, to) where `word` occurs as a whole word.
const wholeWordAt = (folded, word, from, to) => {
  const found = []
  for (let at = folded.indexOf(word, from); at !== -1 && at + word.length <= to; at = folded.indexOf(word, at + 1)) {
    const before = at === 0 ? ' ' : folded[at - 1]
    const after = at + word.length >= folded.length ? ' ' : folded[at + word.length]
    if (before === ' ' && after === ' ') found.push(at)
  }
  return found
}

// How much of the most an alignment could score it must reach to be believed.
const CONFIDENT = 0.4
// The words either side of the click tried when the whole context fails.
const NARROW = 3

/**
 * The best alignment of a click context with folded text: within
 * `[from, to)` first and, when `elsewhere` and the words are not (well)
 * there, the best of the places elsewhere that hold them, when clearly
 * better. When the whole context is not found (it runs from the text into a
 * footnote below it), the few words right around the click.
 *
 * @param {{folded: string}} fold
 * @param {{word: string, offset: number, before: string[], after: string[]}} context
 * @param {{from?: number, to?: number, prefer?: number[] | null, elsewhere?: boolean}} [where]
 * @returns {{q: string, caret: number, first: number, last: number, result: object} | null}
 *   The folded query (see `contextQuery`) and its alignment (see `align`).
 */
export const findContext = (fold, context, { from = 0, to = fold.folded.length, prefer = null, elsewhere = true } = {}) => {
  const search = (ctx) => {
    const query = contextQuery(ctx)
    const { q, first, last } = query
    if (!q.trim()) return null
    const needed = CONFIDENT * selfScore(q)
    // An alignment answers for the click when a character of the clicked
    // word matched (or a placeholder took it), or when letters on both sides
    // of it did: the word is then the source between them (a symbol the
    // source writes as a command).
    const truly = (r, k) => {
      const p = r.pairs.get(k)
      return Boolean(p && (p.how === 'absorbed' || (q[k] !== ' ' && fold.folded[p.j] === q[k])))
    }
    const anchored = (r, k, step) => {
      for (let n = 0; n < 4 && k >= 0 && k < q.length; n++, k += step) if (truly(r, k)) return true
      return false
    }
    const covers = (r) => {
      if (!r) return false
      for (let k = first; k <= last; k++) if (truly(r, k)) return true
      return anchored(r, first - 1, -1) && anchored(r, last + 1, 1)
    }
    let result = align(q, fold.folded, from, to, prefer)
    if (elsewhere && (!covers(result) || result.score < needed)) {
      let best = null
      for (const [a, b] of candidateWindows(fold, q, first, last)) {
        const r = align(q, fold.folded, a, b, prefer)
        if (covers(r) && (!best || r.score > best.score)) best = r
      }
      if (best && (!covers(result) || best.score > result.score + 6)) result = best
    }
    if (!covers(result) || result.score < Math.min(needed, 10)) return null
    if (result.score < needed && first <= last) {
      // A weak alignment is believed only if it holds most of the clicked
      // word itself, not a few letters of it next to a common word.
      let held = 0
      for (let k = first; k <= last; k++) if (truly(result, k)) held++
      if (held < (last - first + 1) / 2) return null
    }
    return { ...query, result }
  }
  return search(context) || search({ ...context, before: (context.before || []).slice(-NARROW), after: (context.after || []).slice(0, NARROW) })
}

/**
 * The index in `text` of the caret of a context `findContext` found.
 *
 * @param {string} text
 * @param {{folded: string, origin: number[], originEnd: number[], placeholders: Map, spans: object[]}} fold
 * @param {object} found From `findContext`.
 * @param {{between?: RegExp, placeholderAt?: (info: object) => {index: number, kind: string}}} [how]
 *   `between`: the source characters skipped to reach a clicked word that
 *   did not match, from its left neighbour (markup, spaces); `placeholderAt`:
 *   where a click on generated text lands (default: the placeholder's
 *   `target`).
 * @returns {{index: number, kind: string} | null} `kind` is 'text', 'math'
 *   or a placeholder's kind.
 */
export const caretIndex = (text, fold, found, { between = /[\s{}$~^_]/, placeholderAt = (info) => ({ index: info.target, kind: info.kind }) } = {}) => {
  const { q, caret, first, last, result } = found
  const kindAt = (index) => {
    for (const span of fold.spans) {
      if ((span.kind === 'math' || span.kind === 'display') && span.start <= index && index < span.end) return 'math'
    }
    return 'text'
  }
  const at = (index) => ({ index, kind: kindAt(index) })
  const matched = (k) => {
    const p = result.pairs.get(k)
    return p && p.how === 'match' && fold.folded[p.j] === q[k] ? p : null
  }
  // A boundary at the word's end: after its last character.
  const prev = caret > first ? matched(caret - 1) : null
  // (Also where the caret is at a break inside the word: "sizes|.¹".)
  if ((caret > last || q[caret] === ' ') && prev) return at(fold.originEnd[prev.j])
  // The clicked character, matched or absorbed.
  const here = result.pairs.get(caret)
  if (caret <= last && matched(caret)) return at(fold.origin[here.j])
  if (here && here.how === 'absorbed') {
    const info = fold.placeholders.get(here.j)
    if (info) return placeholderAt(info)
  }
  if (prev) return at(fold.originEnd[prev.j])
  // Some of the clicked word matched: its nearest matched character.
  const width = last - first + 1
  for (let d = 1; d <= width; d++) {
    for (const k of [caret - d, caret + d]) {
      if (k < first || k > last) continue
      const p = result.pairs.get(k)
      if (p && p.how === 'match' && fold.folded[p.j] === q[k]) return at(k < caret ? fold.originEnd[p.j] : fold.origin[p.j])
      if (p && p.how === 'absorbed') {
        const info = fold.placeholders.get(p.j)
        if (info) return placeholderAt(info)
      }
    }
  }
  // The clicked word did not match (a symbol the source writes as a command):
  // the source between its matched neighbours, at its first command or letter.
  let left = null
  let right = null
  for (let k = first - 1; k >= 0 && !left; k--) {
    const p = result.pairs.get(k)
    if (p && p.how === 'match') left = p
  }
  for (let k = last + 1; k < q.length && !right; k++) {
    const p = result.pairs.get(k)
    if (p && p.how === 'match') right = p
  }
  if (left || right) {
    let index = left ? fold.originEnd[left.j] : fold.origin[right.j]
    const stop = right ? fold.origin[right.j] : text.length
    while (index < stop && between.test(text[index])) index++
    return at(index)
  }
  return null
}

/**
 * Where in the source a click in the PDF was.
 *
 * @param {string} text The source file's text (the live buffer).
 * @param {number} line The line SyncTeX names (1-based).
 * @param {{word: string, offset: number, before: string[], after: string[], figure?: boolean} | null} context
 *   The click context (see docs/dev/NEW_EDITOR.md); `figure` when the
 *   clicked text is inside an included figure.
 * @returns {{line: number, column: number, exact: boolean, kind: string}}
 *   `exact` false when the words were not found and the answer is the line
 *   SyncTeX names (its first non-blank character). `kind` says what was hit:
 *   'text', 'math', a placeholder kind from `TARGETS`, 'figure' or 'line'.
 */
export const refineInSource = (text, line, context) => {
  const lineStart = () => {
    const index = indexOf(text, { line, column: 0 })
    let k = index
    while (k < text.length && (text[k] === ' ' || text[k] === '\t')) k++
    return { ...positionOf(text, text[k] === '\n' ? index : k), exact: false, kind: 'line' }
  }
  if (!context || !context.word) return lineStart()
  const fold = foldedSource(text)

  if (context.figure) {
    // Text inside an included figure: its \includegraphics, the one nearest the line.
    const target = indexOf(text, { line, column: 0 })
    let best = null
    for (const span of fold.spans) {
      if (span.kind !== 'graphic') continue
      if (!best || Math.abs(span.start - target) < Math.abs(best.start - target)) best = span
    }
    if (best && Math.abs(positionOf(text, best.start).line - line) <= 10) {
      return { ...positionOf(text, best.start), exact: true, kind: 'figure' }
    }
    return lineStart()
  }

  // First the lines SyncTeX names, then the places elsewhere that hold the
  // words. A click in the reference list is answered from its .bib entry
  // alone: the printed neighbours of the clicked word are partly the previous
  // reference's, and the entry's fields are in another order than the print.
  const entry = bibEntryRange(text, fold, line)
  const [from, to] = entry || windowAround(text, fold, line)
  const prefer = entry || [foldedAt(fold.origin, indexOf(text, { line, column: 0 })), foldedAt(fold.origin, indexOf(text, { line: line + 1, column: 0 }))]
  const found = findContext(fold, context, { from, to, prefer, elsewhere: !entry })
  const answer = ({ index, kind }) => ({ ...positionOf(text, index), exact: true, kind })
  // In a .bib entry, the clicked word alone when the entry holds it once: a
  // year, which the print puts after the authors and the .bib in a field of
  // its own.
  const alone = () => {
    if (!entry) return null
    const query = contextQuery({ ...context, before: [], after: [] })
    if (query.first === -1) return null
    const word = query.q.slice(query.first, query.last + 1)
    const places = word.length >= 2 ? wholeWordAt(fold.folded, word, from, to) : []
    if (places.length !== 1) return null
    const k = query.caret - query.first
    const j = places[0]
    return answer({ index: k >= word.length ? fold.originEnd[j + word.length - 1] : fold.origin[j + k], kind: 'text' })
  }
  if (!found) return alone() || lineStart()
  if (entry) {
    const { q, first, last, result } = found
    let any = false
    for (let k = first; k <= last && !any; k++) {
      const p = result.pairs.get(k)
      any = Boolean(p && p.how === 'match' && fold.folded[p.j] === q[k])
    }
    const lone = any ? null : alone()
    if (lone) return lone
  }
  const hit = caretIndex(text, fold, found, {
    placeholderAt: (info) => ({ index: info.kind === 'cite' ? citedKey(info, context.word) : info.target, kind: info.kind })
  })
  return hit ? answer(hit) : lineStart()
}

// ---------------------------------------------------------------------------
// Source to PDF

/**
 * The click context the PDF would give for a place in the source: the
 * folded words around it, so that `locateOnPage` can find them on the page.
 *
 * When the place is inside a command that prints generated text (a
 * citation's key, a \ref), the word is PLACEHOLDER: whatever the PDF prints
 * there.
 *
 * @returns {{word: string, offset: number, before: string[], after: string[]} | null}
 */
export const contextAtSource = (text, { line, column }, reach = 15) =>
  contextAt(text, foldedSource(text), indexOf(text, { line, column }), reach, ['cite', 'ref', 'item', 'generated'])

// Where the folded characters near `index` are in another order than their
// origins (math folded in the order KaTeX writes it, see
// src/common/blogSync/foldMarkdown.js), a search by origin does not work:
// the character starting at the index, or else the one ending there, found
// one by one. -1 where the origins are in order or neither is near; the end
// of character j is returned as -2 - j.
const outOfOrder = (fold, index, isWordChar) => {
  const { origin, originEnd } = fold
  const k = foldedAt(origin, index)
  const from = Math.max(0, k - 64)
  const to = Math.min(origin.length, k + 64)
  let ordered = true
  for (let n = from + 1; n < to && ordered; n++) ordered = origin[n] >= origin[n - 1]
  if (ordered) return -1
  let ending = -1
  for (let n = from; n < to; n++) {
    if (!isWordChar(n)) continue
    if (origin[n] === index) return n
    if (originEnd[n] === index && ending === -1) ending = n
  }
  return ending === -1 ? -1 : -2 - ending
}

/**
 * The click context for index `index` of `text`, from its fold.
 *
 * @param {string[]} wordKinds Kinds of placeholder that are the word when
 *   the index is inside the source they stand for.
 * @returns {{word: string, offset: number, before: string[], after: string[]} | null}
 */
export const contextAt = (text, fold, index, reach, wordKinds) => {
  const { folded, origin, originEnd } = fold
  if (!folded.length) return null

  // Inside a command with generated text: the placeholder is the word.
  let k = -1
  for (const [at, info] of fold.placeholders) {
    if (info.start <= index && index < info.end && wordKinds.includes(info.kind)) {
      k = at
      break
    }
  }
  let atEnd = false
  const isWordChar = (n) => n >= 0 && n < folded.length && folded[n] !== ' ' && folded[n] !== PLACEHOLDER
  if (k === -1) k = outOfOrder(fold, index, isWordChar)
  if (k !== -1 && k < 0) {
    // (Encoded as -2 - j: at the end of character j.)
    k = -2 - k
    atEnd = true
  } else if (k === -1) {
    k = foldedAt(origin, index)
    // A space stands where the letter after it is: at that letter, the letter.
    if (folded[k] === ' ' && isWordChar(k + 1) && origin[k + 1] === index) k++
    if (isWordChar(k - 1) && origin[k - 1] < index && index < originEnd[k - 1]) {
      // Inside the source of one folded character (`\'e`, `\alpha`): before it.
      k--
    } else if (isWordChar(k - 1) && originEnd[k - 1] <= index && !(isWordChar(k) && origin[k] === index)) {
      // Right after a word, with no letter starting here: at that word's end,
      // when nothing but spaces and punctuation lie between.
      const between = text.slice(originEnd[k - 1], index)
      if (!/[\p{L}\p{N}\\\s]/u.test(between)) {
        k--
        atEnd = true
      }
    }
    if (k >= folded.length) {
      k = folded.length - 1
      atEnd = true
    }
    // Between words: the next one.
    while (k < folded.length && folded[k] === ' ') k++
    if (k >= folded.length) {
      k = folded.length - 1
      while (k > 0 && folded[k] === ' ') k--
      atEnd = true
    }
  }
  let start = k
  while (start > 0 && folded[start - 1] !== ' ') start--
  let end = k
  while (end < folded.length && folded[end] !== ' ') end++
  let offset = 0
  if (folded[k] !== PLACEHOLDER) offset = atEnd ? k + 1 - start : k - start
  const word = folded.slice(start, end)
  const before = folded.slice(0, start).split(' ').filter(Boolean).slice(-reach)
  const after = folded.slice(end).split(' ').filter(Boolean).slice(0, reach)
  return { word, offset, before, after }
}

// How far around the SyncTeX boxes words are considered, in points.
const NEAR = 4

/**
 * Where on the page the words of a context are.
 *
 * @param {Array<{text: string, x: number, y: number, width: number, height: number, edges?: number[], page?: number}>} words
 *   The words of the page(s), in reading order; `edges` the x of each
 *   character boundary (see pageText.js).
 * @param {{word: string, offset: number, before: string[], after: string[]}} context From `contextAtSource`.
 * @param {Array<{page?: number, x, y, width, height}>} [nearBoxes] Where SyncTeX puts
 *   the source line: words outside them (and a few lines around) are not considered.
 * @returns {{page?: number, x, y, width, height, caret: number, index: number} | null}
 *   The word's box, the x of the boundary the source caret is at, and the
 *   word's index.
 */
export const locateOnPage = (words, context, nearBoxes = []) => {
  if (!context || !words.length) return null
  // The page text, folded, with where each folded character came from.
  let raw = ''
  const wordOf = []
  const charOf = []
  words.forEach((word, w) => {
    if (raw) raw += ' '
    for (let c = 0; c < word.text.length; c++) {
      wordOf[raw.length + c] = w
      charOf[raw.length + c] = c
    }
    raw += word.text
  })
  const page = foldPlain(raw)

  // The part of it near the boxes, with some words either side.
  let from = 0
  let to = page.folded.length
  // The words in the boxes, which win a tie (a phrase printed twice).
  let prefer = null
  if (nearBoxes.length) {
    const near = (word) =>
      nearBoxes.some(
        (b) =>
          (b.page === undefined || word.page === undefined || b.page === word.page) &&
          word.x + word.width >= b.x - NEAR &&
          word.x <= b.x + b.width + NEAR &&
          word.y + word.height >= b.y - NEAR &&
          word.y <= b.y + b.height + NEAR
      )
    const inside = words.map((w, i) => (near(w) ? i : -1)).filter((i) => i !== -1)
    if (inside.length) {
      const firstWord = Math.max(0, inside[0] - 30)
      const lastWord = Math.min(words.length - 1, inside[inside.length - 1] + 30)
      from = page.origin.findIndex((o) => wordOf[o] >= firstWord)
      let k = page.origin.length
      while (k > 0 && wordOf[page.origin[k - 1]] > lastWord) k--
      to = k
      if (from === -1) from = 0
      const inFirst = page.origin.findIndex((o) => wordOf[o] >= inside[0])
      let inEnd = page.origin.length
      while (inEnd > 0 && wordOf[page.origin[inEnd - 1]] > inside[inside.length - 1]) inEnd--
      prefer = [Math.max(0, inFirst), inEnd]
    }
  }

  const found = findOnPage(page.folded, context, { from, to, prefer })
  if (!found) return null
  const boxOf = (w, c) => {
    const word = words[w]
    const caretX = word.edges ? word.edges[Math.min(c, word.edges.length - 1)] : word.x
    return { ...(word.page !== undefined ? { page: word.page } : {}), x: word.x, y: word.y, width: word.width, height: word.height, caret: caretX, index: w }
  }
  const o = page.origin[found.j]
  // Generated text: the start of the word it begins in.
  return boxOf(wordOf[o], found.generated ? 0 : charOf[o] + (found.after ? 1 : 0))
}

/**
 * Where in folded page text the caret of a context is.
 *
 * The context is aligned within `[from, to)` (preferring `prefer` on a
 * tie); when that does not hold the clicked word itself (the title block,
 * which SyncTeX credits to the class's \maketitle and not to the \title
 * line), with the whole text, if that does.
 *
 * @returns {{j: number, after: boolean, generated?: boolean} | null} The
 *   folded character the caret is at: before it, or after it when `after`.
 *   For a context whose word is generated text (PLACEHOLDER), the first page
 *   character it took, and `generated`.
 */
export const findOnPage = (folded, context, { from = 0, to = folded.length, prefer = null } = {}) => {
  if (!context) return null
  const { q, caret, first, last } = contextQuery(context)
  if (!q.trim()) return null
  let result = align(q, folded, from, to, prefer)
  const holdsWord = (r) => {
    for (let k = first; k <= last; k++) {
      const p = r && r.pairs.get(k)
      if (p && p.how === 'match' && folded[p.j] === q[k]) return true
    }
    return false
  }
  const narrowed = from > 0 || to < folded.length
  if (narrowed && first !== -1 && q[first] !== PLACEHOLDER && (!holdsWord(result) || result.score < CONFIDENT * selfScore(q))) {
    const wide = align(q, folded, 0, folded.length)
    if (holdsWord(wide) && (!result || wide.score > result.score)) result = wide
  }
  if (!result || result.score < Math.min(CONFIDENT * selfScore(q), 12)) return null
  return caretOnPage(folded, context, { q, caret, first, last, result })
}

/**
 * Where in folded page text the caret of a context found there is (see
 * `findOnPage`).
 *
 * @param {object} found The context's query and alignment (see `findContext`).
 */
export const caretOnPage = (folded, context, { q, caret, first, last, result }) => {
  if (context.word === PLACEHOLDER || (first !== -1 && q[first] === PLACEHOLDER)) {
    // The generated text: the page character the placeholder took first.
    const at = result.pairs.get(first)
    return at ? { j: at.j, after: false, generated: true } : null
  }

  const matched = (k) => {
    const p = result.pairs.get(k)
    return p && p.how === 'match' && q[k] !== ' ' && folded[p.j] === q[k] ? p : null
  }
  const prev = caret > first ? matched(caret - 1) : null
  if (caret > last && prev) return { j: prev.j, after: true }
  const at = matched(caret)
  if (at) return { j: at.j, after: false }
  if (prev) return { j: prev.j, after: true }
  for (let d = 1; d < q.length; d++) {
    for (const k of [caret - d, caret + d]) {
      const p = matched(k)
      if (p) return { j: p.j, after: k < caret }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Lines of an edited text

// Past this many line pairs in the changed part, lines are mapped by
// proportion instead of by a diff.
const MAX_DIFF_CELLS = 4e6

/**
 * The line of `toText` that line `line` of `fromText` became.
 *
 * SyncTeX's lines are those of the text the PDF was built from, the editor's
 * those of the live buffer, and they part as soon as a line is added or
 * removed. Map the caret's line into the built text before `sourceToPdf`,
 * and SyncTeX's line into the live text before `refineInSource`.
 *
 * A line that survived the edit maps to itself in its new place. A line that
 * was edited or removed maps to the line between its surviving neighbours at
 * the same distance from the one above, or, with nothing between them now, to
 * the line after the one above.
 *
 * @returns {number} 1-based, within `toText`.
 */
export const mapLine = (fromText, toText, line) => {
  const a = fromText.split('\n')
  const b = toText.split('\n')
  const at = Math.min(Math.max(1, line), a.length)
  if (fromText === toText) return at
  // The unchanged head and tail.
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  if (at <= head) return at
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  if (at > a.length - tail) return at + b.length - a.length

  // The changed middle: a[head, a.length - tail) became b[head, b.length - tail).
  const n = a.length - tail - head
  const m = b.length - tail - head
  const i0 = at - 1 - head
  const result = (j) => Math.min(b.length, Math.max(1, head + j + 1))
  if (!m) return result(0)
  if (n * m > MAX_DIFF_CELLS) return result(Math.min(m - 1, Math.round((i0 * m) / n)))

  // Lines as numbers, then the longest common subsequence of the middle.
  const ids = new Map()
  const id = (s) => {
    let v = ids.get(s)
    if (v === undefined) ids.set(s, (v = ids.size))
    return v
  }
  const A = Int32Array.from({ length: n }, (_, k) => id(a[head + k]))
  const B = Int32Array.from({ length: m }, (_, k) => id(b[head + k]))
  const width = m + 1
  // lcs[i * width + j]: the common subsequence's length of A[i..] and B[j..].
  const lcs = Math.min(n, m) < 65535 ? new Uint16Array((n + 1) * width) : new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = A[i] === B[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1])
    }
  }
  // Walk it: the surviving pair above line i0 and the one below.
  let above = [-1, -1]
  let below = [n, m]
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (A[i] === B[j] && lcs[i * width + j] === lcs[(i + 1) * width + j + 1] + 1) {
      if (i === i0) return result(j)
      if (i < i0) {
        above = [i, j]
      } else {
        below = [i, j]
        break
      }
      i++
      j++
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      i++
    } else {
      j++
    }
  }
  const first = above[1] + 1
  const last = below[1] - 1
  if (first > last) return result(first)
  return result(Math.min(last, Math.max(first, above[1] + (i0 - above[0]))))
}
