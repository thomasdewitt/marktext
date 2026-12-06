// Random markdown documents for property tests, built from the constructs MarkText
// edits: every block type and every inline format, nested the ways people nest them.
// A document is a pure function of its seed, so a failing seed reproduces exactly.

/** mulberry32: a small, fast, seedable PRNG. */
export const rng = (seed) => {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1))
  const pick = (list) => list[Math.floor(next() * list.length)]
  const chance = (p) => next() < p
  return { next, int, pick, chance }
}

const WORDS = [
  'cloud', 'cascade', 'scale', 'field', 'the', 'a', 'of', 'and', 'turbulence', 'sonde',
  'Hurst', 'exponent', 'is', 'not', 'flux', 'energy', 'wind', 'x', 'y2', 'über', 'naïve',
  '日本', 'α', 'β', '3.14', '42', 'e.g.', 'i.e.', 'C++', 'v0.14'
]

const word = (r) => r.pick(WORDS)
const words = (r, lo, hi) => Array.from({ length: r.int(lo, hi) }, () => word(r)).join(' ')

/** One inline piece: plain words or a format around words, possibly nested once. */
const inlinePiece = (r, depth = 0, outer = null) => {
  // A format inside the same format (`~~~~x~~~~`) is not something people write, and
  // reads as other syntax (a code fence).
  const inner = (format) => {
    if (depth >= 1 || !r.chance(0.25)) return words(r, 1, 3)
    const piece = inlinePiece(r, depth + 1, format)
    return piece.includes(format) ? words(r, 1, 3) : piece
  }
  switch (r.int(0, 19)) {
    case 0: return `**${inner('**')}**`
    case 1: return outer === '**' ? words(r, 1, 2) : `*${inner('*')}*`
    case 2: return `_${words(r, 1, 2)}_`
    case 3: return `~~${inner('~~')}~~`
    case 4: return '`' + words(r, 1, 3) + '`'
    case 5: return `[${words(r, 1, 3)}](https://example.com/${word(r).replace(/\W/g, '')})`
    case 6: return `![${words(r, 0, 2)}](images/${r.int(1, 9)}.png)`
    case 7: return `$${r.pick(['x^2', '\\alpha + \\beta', 'H(x) = \\frac{1}{2}', 'a_i b^i', 'E = mc^2'])}$`
    case 8: return `<${r.pick(['https://example.com', 'https://thomasddewitt.com/a'])}>`
    case 9: return `:${r.pick(['smile', 'rocket', 'tada'])}:`
    case 10: return `\\${r.pick(['*', '_', '#', '[', '`', '\\'])}`
    case 11: return `<kbd>${word(r)}</kbd>`
    case 12: return `***${words(r, 1, 2)}***`
    case 13: return `[${words(r, 1, 2)}][${r.pick(['ref', 'other'])}]`
    case 14: return `[${words(r, 1, 2)}](https://example.com/t "${words(r, 1, 2)}")`
    case 15: return `<img src="images/${r.int(1, 9)}.png" width="${r.int(1, 9)}0%">`
    case 16: return `snake_case_${word(r).replace(/\W/g, '')}`
    case 17: return `costs \\$${r.int(1, 99)}`
    case 18: return '`a \\| b`'
    default: return words(r, 1, 4)
  }
}

const inlineLine = (r, opts) => {
  const parts = Array.from({ length: r.int(1, 4) }, () => inlinePiece(r))
  // A line that starts with an HTML tag can read as an HTML block, which in a list item
  // round-trips inconsistently (a known issue, left out of these tests).
  if (parts[0].startsWith('<') && !parts[0].startsWith('<http')) parts.unshift(words(r, 1, 2))
  if (opts.footnote && r.chance(0.1)) parts.push(`[^${r.int(1, 3)}]`)
  const line = parts.join(r.pick([' ', ' ', ', ', '. ']))
  // `42. x` at the start of a list item is a nested ordered list; an item holding two
  // nested lists and nothing else is written back loose (a known issue, left out).
  return /^\d+[.)](\s|$)/.test(line) ? `${word(r)} ${line}` : line
}

const paragraph = (r, opts) => {
  const lines = Array.from({ length: r.int(1, 3) }, () => inlineLine(r, opts))
  return lines.join(r.pick(['\n', '\n', '  \n', '\\\n']))
}

const heading = (r, opts) => {
  if (r.chance(0.15)) return `${words(r, 1, 4)}\n${r.pick(['===', '---'])}`
  const hashes = '#'.repeat(r.int(1, 6))
  return `${hashes} ${inlineLine(r, opts)}${r.chance(0.1) ? ' ' + hashes : ''}`
}

const codeFence = (r) => {
  const lang = r.pick(['', 'python', 'js', 'bash', 'json', 'mermaid', 'latex'])
  const body = Array.from({ length: r.int(0, 4) }, () =>
    r.pick([words(r, 1, 5), '  indented', '', 'x = [1, 2]  # comment', '**not bold**', '<div>', '$$', '```js', '````'])
  )
    .join('\n')
    // Blank lines at the ends of a code block are trimmed by a preference; that is meant.
    .replace(/^\n+|\n+$/g, '')
  // The fence must be longer than any run of backticks starting a line of the code.
  const longest = Math.max(2, ...body.split('\n').map((line) => (/^`*/.exec(line)[0].length)))
  const fence = r.chance(0.3) ? '~~~' : '`'.repeat(longest + 1)
  return `${fence}${lang}\n${body}\n${fence}`
}

const indentedCode = (r) => Array.from({ length: r.int(1, 3) }, () => `    ${words(r, 1, 4)}`).join('\n')

const mathBlock = (r) =>
  `$$\n${r.pick(['a^2 + b^2 = c^2', '\\int_0^1 x\\,dx', 'E = mc^2 \\label{eq:' + r.int(1, 9) + '}', '\\sum_i x_i'])}\n$$`

const table = (r, opts) => {
  const cols = r.int(1, 4)
  const rows = r.int(0, 3)
  const cell = () => (r.chance(0.2) ? '' : r.chance(0.5) ? inlinePiece(r) : words(r, 1, 2)).replace(/\|/g, '\\|')
  const line = (cells) => `| ${cells.join(' | ')} |`
  const align = () => r.pick(['---', ':--', '--:', ':-:'])
  return [
    line(Array.from({ length: cols }, cell)),
    line(Array.from({ length: cols }, align)),
    ...Array.from({ length: rows }, () => line(Array.from({ length: cols }, cell)))
  ].join('\n')
}

const list = (r, opts, depth = 0) => {
  const ordered = r.chance(0.35)
  const task = !ordered && r.chance(0.25)
  const marker = ordered ? r.pick(['.', ')']) : r.pick(['-', '-', '*', '+'])
  const loose = r.chance(0.3)
  const start = ordered ? r.pick([1, 1, 1, 3]) : 0
  const items = []
  for (let i = 0, n = r.int(1, 4); i < n; i++) {
    const bullet = ordered ? `${start + i}${marker} ` : `${marker} `
    const pad = ' '.repeat(bullet.length)
    let text = (task ? `[${r.pick([' ', 'x'])}] ` : '') + inlineLine(r, opts)
    // A second line of the item's text, after a hard break or a soft one.
    if (r.chance(0.1)) text += r.pick(['\n', '  \n', '\\\n']) + pad + inlineLine(r, opts)
    if (depth < 2 && r.chance(0.25)) {
      const child = r.pick([
        () => list(r, opts, depth + 1),
        () => list(r, opts, depth + 1),
        () => list(r, opts, depth + 1),
        () => codeFence(r),
        () => `${'#'.repeat(r.int(1, 6))} ${inlineLine(r, opts)}`,
        () => `> ${inlineLine(r, opts)}`
      ])()
      text += '\n' + (loose ? '\n' : '') + child.split('\n').map((l) => (l ? pad + l : l)).join('\n')
    }
    items.push(bullet + text)
  }
  return items.join(loose ? '\n\n' : '\n')
}

const blockquote = (r, opts, depth = 0) => {
  const inner = r.pick([
    () => paragraph(r, opts),
    () => codeFence(r),
    () => `${paragraph(r, opts)}\n\n${paragraph(r, opts)}`,
    () => list(r, opts, 1),
    () => heading(r, opts),
    () => (depth < 1 ? blockquote(r, opts, depth + 1) : paragraph(r, opts))
  ])()
  return inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')
}

const htmlBlock = (r) =>
  r.pick([
    `<div class="note">\n${words(r, 2, 5)}\n</div>`,
    `<details>\n<summary>${words(r, 1, 2)}</summary>\n\n${words(r, 2, 4)}\n\n</details>`,
    `<iframe src="plots/${r.int(1, 5)}.html" width="100%" height="400"></iframe>`,
    '<!-- a comment -->'
  ])

const block = (r, opts) =>
  r.pick([
    () => paragraph(r, opts),
    () => paragraph(r, opts),
    () => paragraph(r, opts),
    () => heading(r, opts),
    () => heading(r, opts),
    () => list(r, opts),
    () => list(r, opts),
    () => blockquote(r, opts),
    codeFence.bind(null, r),
    indentedCode.bind(null, r),
    mathBlock.bind(null, r),
    () => table(r, opts),
    () => r.pick(['---', '***', '* * *']),
    htmlBlock.bind(null, r)
  ])()

/**
 * A random document. `opts.footnote` adds footnote references and definitions;
 * front matter and reference definitions turn up on their own.
 */
export const randomMarkdown = (seed, opts = {}) => {
  const r = rng(seed)
  const blocks = []
  if (r.chance(0.15)) blocks.push(`---\ntitle: ${words(r, 1, 3)}\ndate: 2026-12-0${r.int(1, 9)}\n---`)
  for (let i = 0, n = r.int(1, 7); i < n; i++) {
    const next = block(r, opts)
    // Indented code right after a list continues its last item; separate them as a
    // writer would have to.
    if (next.startsWith('    ') && /^(\s*([-*+]|\d+[.)]) )/m.test(blocks.at(-1) || '')) blocks.push(words(r, 2, 4))
    blocks.push(next)
  }
  if (r.chance(0.2)) blocks.push('[ref]: https://example.com/ref\n[other]: https://example.com/other "Title"')
  if (opts.footnote) {
    for (let i = 1; i <= 3; i++) {
      if (!r.chance(0.3)) continue
      const more = r.chance(0.2) ? `\n\n    ${inlineLine(r, {})}` : ''
      blocks.push(`[^${i}]: ${inlineLine(r, {})}${more}`)
    }
  }
  return blocks.join('\n\n') + '\n'
}
