// Reading a .tex file one line at a time.
//
// `scanLine` reads one line, starting from the state the lines above it left
// (in the preamble, inside an environment, inside display math, ...), and
// returns the state it leaves for the line below. A line's starting state is
// all it needs, so after an edit only the edited lines are read again, plus
// the lines below them until the states agree with what they were before
// (structure.js does that).
//
// Given an array, it also pushes what to decorate on the line, in offsets
// from the line's start:
//
//   { from, to, class }              a mark: mt-syntax, mt-em, mt-chip, mt-comment, ...
//   { from, to, heading, title? }    a heading's title; `heading` is its depth,
//                                    0 for \part up to 4 for \subsubsection
//   { from, to, math: { contentFrom, contentTo } }
//                                    an inline formula, delimiters included
//   { from, to, reveal: [from, to], whole?: [from, to] }
//                                    markup to hide while no end of the selection
//                                    is in `reveal`, either edge included: the
//                                    command and braces of \emph{...} and the like,
//                                    a heading's (revealed on its line), \url's,
//                                    \verb's, the backslash of \% and the like, and
//                                    \href's braces (revealed by the whole link) and
//                                    address (by itself). `whole` is the command it
//                                    belongs to, for moving by word; none for headings.
//   { line: 'mt-source' }            the line is shown as code
//
// What it understands is what the editor shows; it is not a TeX parser. Brace
// groups (an \emph{...} or a \section{...} title) end at the end of their line.

// The states a line can start in. The ones without an environment name are
// shared constants, so most comparisons are by identity.
export const PREAMBLE = Object.freeze({ mode: 'preamble' })
export const PROSE = Object.freeze({ mode: 'prose' })
const IN_DOLLAR_MATH = Object.freeze({ mode: 'prose', math: '$' }) // inside $…$, carried over a line break
const IN_PAREN_MATH = Object.freeze({ mode: 'prose', math: '\\)' }) // inside \(…\)
const IN_DOLLAR_DISPLAY = Object.freeze({ mode: 'display', close: '$$' })
const IN_BRACKET_DISPLAY = Object.freeze({ mode: 'display', close: '\\]' })
const AFTER_DOCUMENT = Object.freeze({ mode: 'end' }) // after \end{document}, which TeX does not read
const environment = (env, depth) => ({ mode: 'env', env, depth })
const verbatim = (env) => ({ mode: 'verbatim', env })

/** Whether two line states are the same. */
export const sameState = (a, b) =>
  a === b || (a.mode === b.mode && a.env === b.env && a.depth === b.depth && a.math === b.math && a.close === b.close)

// Environments that hold prose. Their content stays prose; only \begin, \end
// and \item are dimmed. Every other environment is shown as source.
export const PROSE_ENVIRONMENTS = new Set([
  'itemize', 'enumerate', 'description',
  'abstract', 'quote', 'quotation', 'verse',
  'acknowledgements', 'acknowledgments', 'appendix', 'appendices',
  'theorem', 'lemma', 'proposition', 'corollary', 'definition', 'remark', 'example', 'proof'
])

// Environments TeX reads verbatim: nothing inside is a command or a comment,
// and only their own \end{...} ends them.
const VERBATIM_ENVIRONMENTS = new Set(['verbatim', 'Verbatim', 'BVerbatim', 'lstlisting', 'minted', 'comment', 'filecontents'])

// Sectioning commands and their depth.
export const HEADING_DEPTH = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 }
// copernicus.cls's numbered sections that take no title argument.
const NAMED_HEADINGS = { introduction: 'Introduction', conclusions: 'Conclusions' }

const TEXT_STYLE = {
  emph: 'mt-em',
  textit: 'mt-em',
  textsl: 'mt-em',
  textbf: 'mt-strong',
  texttt: 'mt-mono',
  underline: 'mt-underline',
  uline: 'mt-underline'
}
// Old-style declarations that style the rest of their group: {\em ...}, {\bf ...}
const DECLARATION_STYLE = {
  em: 'mt-em',
  it: 'mt-em',
  itshape: 'mt-em',
  sl: 'mt-em',
  slshape: 'mt-em',
  bf: 'mt-strong',
  bfseries: 'mt-strong',
  tt: 'mt-mono',
  ttfamily: 'mt-mono'
}
const REFERENCES = new Set(['ref', 'eqref', 'pageref', 'autoref', 'Autoref', 'cref', 'Cref', 'nameref', 'vref', 'label'])
// \cite, \citep, \citet, \citealp, \parencite, \textcite, \autocite, \nocite, ...
const isReference = (name) => REFERENCES.has(name) || name.includes('cite')
// Commands whose argument is read as is (a URL may hold % and #), shown monospace.
const RAW_ARGUMENT = new Set(['url', 'href'])
// The characters whose backslash makes them text: \# \$ \% \& \_ \{ \}.
const ESCAPED = new Set([...'#$%&_{}'].map((c) => c.charCodeAt(0)))

const BACKSLASH = 92
const PERCENT = 37
const DOLLAR = 36
const LBRACE = 123
const LBRACKET = 91
const RBRACKET = 93
const LPAREN = 40
const RPAREN = 41
const STAR = 42
const COMMA = 44

const isLetter = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90)
const isSpace = (c) => c === 32 || c === 9
const isBlank = (text) => !/\S/.test(text)

// Where each mode has to look next. Everything between is plain text.
const PROSE_STOP = /[\\%${}]/g
const MATH_STOP = /[\\$%]/g
const SOURCE_STOP = /[\\%]/g

const skipSpaces = (text, i) => {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++
  return i
}

const onlySpacesBefore = (text, i) => {
  for (let k = 0; k < i; k++) if (!isSpace(text.charCodeAt(k))) return false
  return true
}

/** `{name}` at or after `i` (after spaces): { name, to } with `to` just past the brace, or null. */
const environmentName = (text, i) => {
  const open = skipSpaces(text, i)
  if (text.charCodeAt(open) !== LBRACE) return null
  const close = text.indexOf('}', open + 1)
  if (close < 0) return null
  const name = text.slice(open + 1, close)
  return /^[A-Za-z@]+\*?$/.test(name) ? { name, to: close + 1 } : null
}

/** Whether `\begin` (or `\end`, with `word` 'end') starts at `i`. */
const startsWord = (text, i, word) =>
  text.startsWith(word, i + 1) && !isLetter(text.charCodeAt(i + 1 + word.length))

/**
 * Read one line.
 *
 * @param {string} text The line, without its line break.
 * @param {object} start The state the line starts in (PREAMBLE, PROSE, or what the line above returned).
 * @param {Array|null} [out] When given, what to decorate is pushed onto it.
 * @returns {object} The state the next line starts in.
 */
export const scanLine = (text, start, out = null) => {
  const n = text.length
  let state = start
  // A blank line ends the paragraph, and with it a formula left open
  // (TeX would stop with an error there).
  if (state.math && isBlank(text)) state = PROSE

  // The line is shown as code when it starts inside source, or when source
  // (an environment, display math) opens on it after nothing but spaces.
  let sourceLine = state.mode !== 'prose'
  let commentFrom = n
  // An inline formula opened on this line: where its delimiter is, or -1 when
  // it was opened on a line above. And where its TeX starts on this line.
  let mathFrom = -1
  let mathContent = 0
  // Display math opened on this line, for a line that otherwise stays prose.
  let displayFrom = -1
  // Brace groups open in prose: { openFrom, contentFrom } and a `class` or a
  // `heading`; `hides` when the markup [openFrom, contentFrom) and the closing
  // brace hide; `link`, where an \href starts, for the text of one.
  const groups = []

  const mark = (from, to, cls) => {
    if (out && to > from) out.push({ from, to, class: cls })
  }

  // Hide [from, to] while no end of the selection is in `reveal`; `whole`, the command it belongs to.
  const hide = (from, to, reveal, whole) => {
    if (out && to > from) out.push({ from, to, reveal, whole })
  }

  const openSource = (at) => {
    if (!sourceLine && onlySpacesBefore(text, at)) sourceLine = true
  }

  const closeGroup = (at) => {
    const group = groups.pop()
    if (group && out) {
      if (group.class) mark(group.contentFrom, at, group.class)
      else if (group.heading !== undefined && at > group.contentFrom) out.push({ from: group.contentFrom, to: at, heading: group.heading })
      if (group.link !== undefined) {
        // \href{address}{text}: the braces of the text hide with the link, the address with itself.
        const link = [group.link, at + 1]
        hide(group.link, group.openFrom, [group.link, group.openFrom], link)
        hide(group.openFrom, group.contentFrom, link, link)
        hide(at, at + 1, link, link)
      } else if (group.heading !== undefined) {
        // A heading's markup shows while the selection is on its line, as a Markdown heading's #s do.
        hide(group.openFrom, group.contentFrom, [0, n])
        hide(at, at + 1, [0, n])
      } else if (group.hides) {
        const span = [group.openFrom, at + 1]
        hide(group.openFrom, group.contentFrom, span, span)
        hide(at, at + 1, span, span)
      }
    }
    mark(at, at + 1, 'mt-syntax')
  }

  // A command's argument in braces, styled `cls`; the braces and the command dimmed.
  const styledArgument = (at, nameEnd, group) => {
    const open = skipSpaces(text, nameEnd)
    if (text.charCodeAt(open) !== LBRACE) {
      mark(at, nameEnd, 'mt-syntax')
      return nameEnd
    }
    mark(at, open + 1, 'mt-syntax')
    groups.push({ openFrom: at, contentFrom: open + 1, hides: true, ...group })
    return open + 1
  }

  const heading = (at, nameEnd, depth) => {
    let p = nameEnd
    if (text.charCodeAt(p) === STAR) p++
    // A short title for the table of contents, [Short], is dimmed with the command.
    const bracket = skipSpaces(text, p)
    if (text.charCodeAt(bracket) === LBRACKET) {
      const close = text.indexOf(']', bracket)
      if (close >= 0) p = close + 1
    }
    return styledArgument(at, p, { heading: depth })
  }

  // \cite[pre][post]{key1, key2}: the command and brackets dimmed, each key a chip.
  const reference = (at, nameEnd) => {
    let p = nameEnd
    if (text.charCodeAt(p) === STAR) p++
    mark(at, p, 'mt-syntax')
    for (let optional = 0; optional < 2; optional++) {
      const open = skipSpaces(text, p)
      if (text.charCodeAt(open) !== LBRACKET) break
      const close = text.indexOf(']', open)
      if (close < 0) break
      mark(open, open + 1, 'mt-syntax')
      mark(close, close + 1, 'mt-syntax')
      p = close + 1
    }
    const open = skipSpaces(text, p)
    const close = text.charCodeAt(open) === LBRACE ? text.indexOf('}', open) : -1
    if (close < 0) return p
    mark(open, open + 1, 'mt-syntax')
    let keyStart = open + 1
    for (let k = open + 1; k <= close; k++) {
      if (k === close || text.charCodeAt(k) === COMMA) {
        let a = keyStart
        let b = k
        while (a < b && isSpace(text.charCodeAt(a))) a++
        while (b > a && isSpace(text.charCodeAt(b - 1))) b--
        mark(a, b, 'mt-chip')
        keyStart = k + 1
      }
    }
    mark(close, close + 1, 'mt-syntax')
    return close + 1
  }

  // \url{address} and \href{address}{text}: the address read as is, monospace.
  const rawArgument = (at, nameEnd, name) => {
    const open = skipSpaces(text, nameEnd)
    const close = text.charCodeAt(open) === LBRACE ? text.indexOf('}', open) : -1
    if (close < 0) {
      mark(at, nameEnd, 'mt-syntax')
      return nameEnd
    }
    mark(at, open + 1, 'mt-syntax')
    mark(open + 1, close, 'mt-mono')
    mark(close, close + 1, 'mt-syntax')
    if (name === 'url') {
      const url = [at, close + 1]
      hide(at, open + 1, url, url)
      hide(close, close + 1, url, url)
      return close + 1
    }
    // \href's text, in the brace group after the address, is the link.
    const textOpen = skipSpaces(text, close + 1)
    if (text.charCodeAt(textOpen) !== LBRACE) return close + 1
    mark(textOpen, textOpen + 1, 'mt-syntax')
    groups.push({ openFrom: textOpen, contentFrom: textOpen + 1, class: 'mt-link', link: at })
    return textOpen + 1
  }

  // \verb|...| (any delimiter): the text between is verbatim.
  const inlineVerbatim = (at, nameEnd) => {
    let p = nameEnd
    if (text.charCodeAt(p) === STAR) p++
    const close = p < n ? text.indexOf(text[p], p + 1) : -1
    if (close < 0) {
      mark(at, p, 'mt-syntax')
      return p
    }
    mark(at, p + 1, 'mt-syntax')
    mark(p + 1, close, 'mt-mono')
    mark(close, close + 1, 'mt-syntax')
    const verb = [at, close + 1]
    hide(at, p + 1, verb, verb)
    hide(close, close + 1, verb, verb)
    return close + 1
  }

  const beginEnvironment = (at, env) => {
    const base = env.name.endsWith('*') ? env.name.slice(0, -1) : env.name
    if (env.name === 'document' || PROSE_ENVIRONMENTS.has(base)) {
      // An optional argument (an enumerate's label format) is dimmed with it.
      let p = env.to
      if (text.charCodeAt(p) === LBRACKET) {
        const close = text.indexOf(']', p)
        if (close >= 0) p = close + 1
      }
      mark(at, p, 'mt-syntax')
      return p
    }
    openSource(at)
    state = VERBATIM_ENVIRONMENTS.has(base) ? verbatim(env.name) : environment(env.name, 1)
    return env.to
  }

  const endEnvironment = (at, env) => {
    if (env.name === 'document') {
      openSource(at)
      state = AFTER_DOCUMENT
      return env.to
    }
    mark(at, env.to, 'mt-syntax')
    return env.to
  }

  // A command in prose, at `at` (its backslash). Returns where reading goes on.
  const command = (at) => {
    if (at + 1 >= n) return n
    const c = text.charCodeAt(at + 1)
    if (c === LPAREN) {
      state = IN_PAREN_MATH
      mathFrom = at
      mathContent = at + 2
      return at + 2
    }
    if (c === LBRACKET) {
      openSource(at)
      displayFrom = at
      state = IN_BRACKET_DISPLAY
      return at + 2
    }
    if (c === BACKSLASH) {
      mark(at, at + 2, 'mt-syntax')
      return at + 2
    }
    // An escaped character (\%, \$, \{), its backslash hidden as a Markdown
    // escape's is, or a one-symbol command (\, \'): left as text.
    if (!isLetter(c)) {
      if (ESCAPED.has(c)) hide(at, at + 1, [at, at + 2], [at, at + 2])
      return at + 2
    }

    let nameEnd = at + 2
    while (nameEnd < n && isLetter(text.charCodeAt(nameEnd))) nameEnd++
    const name = text.slice(at + 1, nameEnd)

    if (name === 'begin' || name === 'end') {
      const env = environmentName(text, nameEnd)
      if (env) return name === 'begin' ? beginEnvironment(at, env) : endEnvironment(at, env)
    }
    if (name === 'verb') return inlineVerbatim(at, nameEnd)
    if (HEADING_DEPTH[name] !== undefined) return heading(at, nameEnd, HEADING_DEPTH[name])
    if (NAMED_HEADINGS[name]) {
      if (out) out.push({ from: at, to: nameEnd, heading: HEADING_DEPTH.section, title: NAMED_HEADINGS[name] })
      return nameEnd
    }
    if (TEXT_STYLE[name]) return styledArgument(at, nameEnd, { class: TEXT_STYLE[name] })
    const top = groups[groups.length - 1]
    if (DECLARATION_STYLE[name] && top && !top.class && top.heading === undefined && onlySpacesBetween(top.contentFrom, at)) {
      top.class = DECLARATION_STYLE[name]
      top.hides = true
      top.contentFrom = text.charCodeAt(nameEnd) === 32 ? nameEnd + 1 : nameEnd
      mark(at, nameEnd, 'mt-syntax')
      return nameEnd
    }
    if (isReference(name)) return reference(at, nameEnd)
    if (RAW_ARGUMENT.has(name)) return rawArgument(at, nameEnd, name)
    mark(at, nameEnd, 'mt-syntax')
    return nameEnd
  }

  const onlySpacesBetween = (from, to) => {
    for (let k = from; k < to; k++) if (!isSpace(text.charCodeAt(k))) return false
    return true
  }

  const closeMath = (at, end) => {
    if (mathFrom >= 0) {
      if (out) out.push({ from: mathFrom, to: end, math: { contentFrom: mathContent, contentTo: at } })
    } else {
      // Opened on a line above: shown as source, never rendered.
      mark(0, at, 'mt-tex')
      mark(at, end, 'mt-syntax')
    }
    mathFrom = -1
    state = PROSE
    return end
  }

  const closeDisplay = (at, end) => {
    if (displayFrom >= 0 && !sourceLine) {
      mark(displayFrom, displayFrom + 2, 'mt-syntax')
      mark(displayFrom + 2, at, 'mt-tex')
      mark(at, end, 'mt-syntax')
    }
    displayFrom = -1
    state = PROSE
    return end
  }

  const comment = (at) => {
    commentFrom = at
    mark(at, n, 'mt-comment')
    return n
  }

  let i = 0
  while (i < n) {
    const mode = state.mode

    if (mode === 'prose' && !state.math) {
      PROSE_STOP.lastIndex = i
      const found = PROSE_STOP.exec(text)
      if (!found) break
      const at = found.index
      const c = text.charCodeAt(at)
      if (c === BACKSLASH) {
        i = command(at)
      } else if (c === PERCENT) {
        i = comment(at)
      } else if (c === DOLLAR) {
        if (text.charCodeAt(at + 1) === DOLLAR) {
          openSource(at)
          displayFrom = at
          state = IN_DOLLAR_DISPLAY
          i = at + 2
        } else {
          state = IN_DOLLAR_MATH
          mathFrom = at
          mathContent = at + 1
          i = at + 1
        }
      } else if (c === LBRACE) {
        groups.push({ openFrom: at, contentFrom: at + 1 })
        mark(at, at + 1, 'mt-syntax')
        i = at + 1
      } else {
        closeGroup(at)
        i = at + 1
      }
    } else if (mode === 'prose') {
      // Inside an inline formula: look for its end.
      MATH_STOP.lastIndex = i
      const found = MATH_STOP.exec(text)
      if (!found) break
      const at = found.index
      const c = text.charCodeAt(at)
      if (c === BACKSLASH) {
        i = state.math === '\\)' && text.charCodeAt(at + 1) === RPAREN ? closeMath(at, at + 2) : at + 2
      } else if (c === DOLLAR) {
        i = state.math === '$' ? closeMath(at, at + 1) : at + 1
      } else {
        i = comment(at)
      }
    } else if (mode === 'display') {
      MATH_STOP.lastIndex = i
      const found = MATH_STOP.exec(text)
      if (!found) break
      const at = found.index
      const c = text.charCodeAt(at)
      if (c === BACKSLASH) {
        i = state.close === '\\]' && text.charCodeAt(at + 1) === RBRACKET ? closeDisplay(at, at + 2) : at + 2
      } else if (c === DOLLAR) {
        i = state.close === '$$' && text.charCodeAt(at + 1) === DOLLAR ? closeDisplay(at, at + 2) : at + 1
      } else {
        i = comment(at)
      }
    } else if (mode === 'env' || mode === 'preamble') {
      // Source: only comments and the \begin / \end that close it matter.
      SOURCE_STOP.lastIndex = i
      const found = SOURCE_STOP.exec(text)
      if (!found) break
      const at = found.index
      if (text.charCodeAt(at) === PERCENT) {
        i = comment(at)
        continue
      }
      i = at + 2
      if (mode === 'preamble') {
        if (startsWord(text, at, 'begin')) {
          const env = environmentName(text, at + 6)
          if (env && env.name === 'document') {
            state = PROSE
            i = env.to
          }
        }
      } else {
        const begins = startsWord(text, at, 'begin')
        if (begins || startsWord(text, at, 'end')) {
          const env = environmentName(text, at + (begins ? 6 : 4))
          if (env && env.name === state.env) {
            const depth = state.depth + (begins ? 1 : -1)
            state = depth === 0 ? PROSE : environment(state.env, depth)
            i = env.to
          }
        }
      }
    } else if (mode === 'verbatim') {
      const end = '\\end{' + state.env + '}'
      const at = text.indexOf(end, i)
      if (at < 0) break
      state = PROSE
      i = at + end.length
    } else {
      break // after \end{document}
    }
  }

  if (out) {
    // What is still open at the end of the line runs to the end of it (or to its comment).
    for (const group of groups) {
      if (group.class) mark(group.contentFrom, commentFrom, group.class)
      else if (group.heading !== undefined && commentFrom > group.contentFrom) {
        out.push({ from: group.contentFrom, to: commentFrom, heading: group.heading })
      }
    }
    if (state.math) {
      if (mathFrom >= 0) mark(mathFrom, mathContent, 'mt-syntax')
      mark(mathFrom >= 0 ? mathContent : 0, commentFrom, 'mt-tex')
    }
    if (state.mode === 'display' && displayFrom >= 0 && !sourceLine) {
      mark(displayFrom, displayFrom + 2, 'mt-syntax')
      mark(displayFrom + 2, commentFrom, 'mt-tex')
    }
    if (sourceLine) out.push({ line: 'mt-source' })
  }
  return state
}

/** The state of the first line: in the preamble when the document has one. */
export const firstState = (hasPreamble) => (hasPreamble ? PREAMBLE : PROSE)

/**
 * Whether a document has a preamble: a \begin{document} outside a comment.
 * A file without one (a chapter brought in with \input) is all body.
 */
export const hasPreamble = (text) => {
  const pattern = /\\begin[ \t]*\{document\}/g
  let found
  while ((found = pattern.exec(text))) {
    const lineStart = text.lastIndexOf('\n', found.index - 1) + 1
    if (!/(^|[^\\])(\\\\)*%/.test(text.slice(lineStart, found.index))) return true
  }
  return false
}
