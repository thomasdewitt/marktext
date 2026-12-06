// The LaTeX layer keeps what it knows about the document up to date edit by
// edit. These tests check that, after any edit, it knows exactly what reading
// the edited document from scratch would.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { latex } from '@/editor/languages/latex'
import { latexStructure } from '@/editor/languages/latex/structure'
import { sameState } from '@/editor/languages/latex/scan'
import { sameMacros } from '@/editor/languages/latex/macros'

const STEAM_PAPER = join(homedir(), 'code-and-data/turbulon-model/paper/main.tex')

const fresh = (doc) => EditorState.create({ doc, extensions: latex() })

/** Whether the structure kept by edits equals the one read from scratch; a message when not. */
const differences = (state) => {
  const kept = state.field(latexStructure)
  const read = fresh(state.doc.toString()).field(latexStructure)
  if (kept.lines.length !== read.lines.length) return `${kept.lines.length} line states, expected ${read.lines.length}`
  const line = kept.lines.findIndex((value, k) => !sameState(value, read.lines[k]))
  if (line >= 0) return `line ${line + 1} starts in ${JSON.stringify(kept.lines[line])}, expected ${JSON.stringify(read.lines[line])}`
  if (kept.hasPreamble !== read.hasPreamble) return `hasPreamble ${kept.hasPreamble}`
  if (kept.topDepth !== read.topDepth) return `topDepth ${kept.topDepth}, expected ${read.topDepth}`
  if (!sameMacros(kept.macros, read.macros)) return `macros ${JSON.stringify(kept.macros)}, expected ${JSON.stringify(read.macros)}`
  return null
}

// A small seeded generator (mulberry32), so a failure can be replayed.
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// Pieces that change what the layer knows, plus ordinary text.
const PIECES = [
  '$', '$$', '\\(', '\\)', '\\[', '\\]', '%', '\\%', '{', '}', '\n', '\n\n', 'text ', 'x',
  '\\begin{figure}', '\\end{figure}', '\\begin{align}', '\\end{align}', '\\begin{itemize}', '\\item ',
  '\\begin{verbatim}', '\\end{verbatim}', '\\begin{document}', '\\end{document}',
  '\\section{A}', '\\chapter{B}', '\\part{C}', '\\subsection{D}', '\\introduction',
  '\\newcommand{\\R}{\\mathbb{R}}', '\\newcommand', '\\DeclareMathOperator{\\Tr}{Tr}', '\\def\\e{e}',
  '\\emph{', '\\cite{k}', '$\\R$'
]

const BASE = [
  '\\documentclass{article}',
  '\\newcommand{\\R}{\\mathbb{R}}',
  '\\begin{document}',
  '\\section{Intro}',
  'Text with $x \\in \\R$ and \\cite{a}. % note',
  '',
  '\\begin{equation}',
  'E = mc^2',
  '\\end{equation}',
  '',
  '\\subsection{More}',
  'And \\[ y \\] here.',
  '\\end{document}'
].join('\n')

const randomEdit = (state, next) => {
  const length = state.doc.length
  const from = Math.floor(next() * (length + 1))
  if (next() < 0.4 && length > 0) {
    // Delete up to 30 characters, or a whole line now and then.
    const to = next() < 0.1 ? state.doc.lineAt(from).to : Math.min(length, from + 1 + Math.floor(next() * 30))
    return { from, to }
  }
  return { from, insert: PIECES[Math.floor(next() * PIECES.length)] }
}

const runEdits = (doc, seed, edits) => {
  const next = random(seed)
  let state = fresh(doc)
  for (let step = 0; step < edits; step++) {
    const change = randomEdit(state, next)
    // Now and then, two changes in one transaction (as a multi-cursor edit makes).
    const changes = next() < 0.1 ? [change, randomEdit(state, next)].sort((a, b) => a.from - b.from) : [change]
    if (changes.length === 2 && (changes[0].to ?? changes[0].from) > changes[1].from) changes.pop()
    state = state.update({ changes }).state
    const problem = differences(state)
    if (problem) return `seed ${seed}, edit ${step + 1} (${JSON.stringify(changes)}): ${problem}`
  }
  return null
}

describe('LaTeX layer: keeping the document structure up to date', () => {
  it('reads lines, preamble, headings and macros as a fresh read would', () => {
    const state = fresh(BASE)
    const structure = state.field(latexStructure)
    expect(structure.hasPreamble).toBe(true)
    expect(structure.topDepth).toBe(2)
    expect(structure.macros).toMatchObject({ '\\R': '\\mathbb{R}' })
    expect(structure.lines).toHaveLength(state.doc.lines + 1)
  })

  it('re-reads only the edited line when typing in a paragraph', () => {
    const state = fresh(BASE)
    const before = state.field(latexStructure)
    const after = state.update({ changes: { from: state.doc.line(5).from + 4, insert: 'more ' } }).state.field(latexStructure)
    // The states of the lines below are the same objects, not re-read copies.
    expect(after.lines.slice(6)).toEqual(before.lines.slice(6))
    expect(after.lines.slice(6).every((value, k) => value === before.lines[6 + k])).toBe(true)
    expect(after.macros).toBe(before.macros)
  })

  it('carries an environment opened by an edit to the lines below, and closes it again', () => {
    let state = fresh('a\n\nb\n\nc')
    state = state.update({ changes: { from: 1, insert: '\\begin{figure}' } }).state
    expect(state.field(latexStructure).lines.slice(1).every((value) => value.mode === 'env')).toBe(true)
    state = state.update({ changes: { from: state.doc.length, insert: '\\end{figure}' } }).state
    expect(differences(state)).toBeNull()
    expect(state.field(latexStructure).lines.at(-1).mode).toBe('prose')
  })

  it('notices a \\begin{document} typed or deleted, which makes or unmakes the preamble', () => {
    let state = fresh('\\usepackage{x}\nText.')
    expect(state.field(latexStructure).hasPreamble).toBe(false)
    state = state.update({ changes: { from: 15, insert: '\\begin{document}\n' } }).state
    expect(state.field(latexStructure).hasPreamble).toBe(true)
    expect(state.field(latexStructure).lines[1].mode).toBe('preamble')
    state = state.update({ changes: { from: 15, to: 16 } }).state
    expect(state.field(latexStructure).hasPreamble).toBe(false)
    expect(differences(state)).toBeNull()
  })

  it('notices an edit inside a definition that spans lines', () => {
    let state = fresh('\\newcommand{\\v}[1]{\n  \\mathbf{#1}\n}\nText $\\v{x}$')
    const at = state.doc.toString().indexOf('mathbf')
    state = state.update({ changes: { from: at, to: at + 6, insert: 'vec' } }).state
    expect(state.field(latexStructure).macros).toMatchObject({ '\\v': '\n  \\vec{#1}\n' })
  })

  it('notices a \\chapter added above sections, which moves the sections to level 2', () => {
    let state = fresh('\\section{A}\ntext')
    expect(state.field(latexStructure).topDepth).toBe(2)
    state = state.update({ changes: { from: 0, insert: '\\chapter{One}\n' } }).state
    expect(state.field(latexStructure).topDepth).toBe(1)
    state = state.update({ changes: { from: 0, insert: '%' } }).state
    expect(state.field(latexStructure).topDepth).toBe(2)
  })

  // MT_LATEX_SEEDS=2000 runs more random sessions than the default 30.
  const seeds = Number(process.env.MT_LATEX_SEEDS) || 30

  it(`stays equal to a fresh read through ${seeds} sessions of 50 random edits of a small document`, () => {
    for (let seed = 1; seed <= seeds; seed++) expect(runEdits(BASE, seed, 50)).toBeNull()
  })

  it.skipIf(!existsSync(STEAM_PAPER))('stays equal to a fresh read through random edits of the STEAM paper', () => {
    const paper = readFileSync(STEAM_PAPER, 'utf8')
    for (let seed = 1; seed <= Math.max(3, seeds / 50); seed++) expect(runEdits(paper, seed, 40)).toBeNull()
  }, 300000)
})
