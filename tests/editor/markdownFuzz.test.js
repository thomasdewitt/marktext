// Random documents, random edits, random menu commands. After every step the
// Markdown layer must show what it would show for the same text and selection
// read from scratch: the same syntax tree (the parser is incremental, and the
// blocks added in syntax.js must survive that), the same decorations, the
// same images. Nothing may throw.
//
// MT_MD_FUZZ_SEEDS=500 runs more sessions than the default 40; a failure
// names its seed and step.

import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { commands, decorations, markdown } from '@/editor/languages/markdown'
import { indentListItem, outdentListItem } from '@/editor/languages/markdown/lists'
import { insertNewline, insertSoftBreak } from '@/editor/languages/markdown/enter'
import { shownImages } from '@/editor/languages/markdown/images'
import { randomMarkdown, rng } from '../fuzz/markdownGen.mjs'
import { parsed } from './markdownHelpers'

const PATH = '/notes/today.md'

// Pieces that change what the layer reads, and ordinary text.
const PIECES = [
  '*', '**', '_', '`', '```\n', '\n```\n', '$', '$$', '\n$$\n', '\n', '\n\n', '> ', '- ', '1. ', '2) ', '- [ ] ',
  '[x]', '[^1]', '[^1]: ', '\n[^n]: note\n', '---', '\n---\n', '+++\n', '# ', '## ', '\n===\n', '|', '| a | b |\n|---|---|\n',
  '<u>', '</u>', '<mark>', '</mark>', '<sup>', '</sub>', '![a](a.png)', '![b](<b c.png>)', '[l](u)', '~~', '^', '~',
  '\\', '\\eqref{a}', '<div>\n', '</div>\n', '<!-- ', ' -->', '    ', '  ', 'text ', 'x', 'α'
]

const EXTRA_KEYS = { enter: insertNewline, shiftEnter: insertSoftBreak, tab: indentListItem, shiftTab: outdentListItem }
const ACTIONS = { ...commands, ...EXTRA_KEYS }
const ACTION_NAMES = Object.keys(ACTIONS)

const fresh = (state) =>
  parsed(EditorState.create({ doc: state.doc.toString(), selection: state.selection, extensions: markdown({ pathname: PATH }) }))

/** The tree as text: every node's name and range. */
const treeText = (state) => {
  const out = []
  syntaxTree(state).iterate({
    enter: (node) => {
      out.push(`${node.name}:${node.from}-${node.to}`)
    }
  })
  return out.join(' ')
}

const decorationText = (state) =>
  decorations(state, 0, state.doc.length)
    .map((spec) => `${spec.from}-${spec.to} ${spec.class ?? spec.line ?? JSON.stringify(spec.widget)}`)
    .sort()
    .join('\n')

/** How the kept state differs from a fresh read of its text; null when it does not. */
const difference = (state) => {
  const read = fresh(state)
  if (treeText(state) !== treeText(read)) return 'the syntax tree differs from a fresh parse'
  if (decorationText(state) !== decorationText(read)) return 'the decorations differ from a fresh read'
  if (JSON.stringify(shownImages(state)) !== JSON.stringify(shownImages(read))) return 'the images differ from a fresh read'
  return null
}

const randomSelection = (r, length) => {
  const anchor = r.int(0, length)
  return r.chance(0.6) ? EditorSelection.cursor(anchor) : EditorSelection.range(anchor, r.int(0, length))
}

const randomEdit = (r, state) => {
  const length = state.doc.length
  const from = r.int(0, length)
  if (r.chance(0.35) && length > 0) {
    const to = r.chance(0.1) ? state.doc.lineAt(from).to : Math.min(length, from + r.int(1, 30))
    return { from, to }
  }
  return { from, insert: r.pick(PIECES) }
}

/** One step: an edit, a selection, or a command at a random selection. Returns [state, what was done]. */
const step = (r, state) => {
  const roll = r.next()
  if (roll < 0.6) {
    const changes = [randomEdit(r, state)]
    if (r.chance(0.1)) {
      changes.push(randomEdit(r, state))
      changes.sort((a, b) => a.from - b.from)
      if ((changes[0].to ?? changes[0].from) > changes[1].from) changes.pop()
    }
    return [state.update({ changes }).state, `edit ${JSON.stringify(changes)}`]
  }
  const selection = randomSelection(r, state.doc.length)
  if (roll < 0.75) return [state.update({ selection }).state, `select ${selection.anchor}-${selection.head}`]
  const name = r.pick(ACTION_NAMES)
  const at = state.update({ selection }).state
  let next = at
  ACTIONS[name]({ state: at, dispatch: (transaction) => (next = transaction.state) })
  return [next, `${name} at ${selection.anchor}-${selection.head}`]
}

const session = (seed, steps) => {
  const r = rng(seed)
  let state = parsed(EditorState.create({ doc: randomMarkdown(seed, { footnote: true }), extensions: markdown({ pathname: PATH }) }))
  for (let k = 1; k <= steps; k++) {
    let done
    try {
      ;[state, done] = step(r, state)
      state = parsed(state)
    } catch (error) {
      return `seed ${seed}, step ${k}: threw ${error.stack}`
    }
    const problem = difference(state)
    if (problem) return `seed ${seed}, step ${k} (${done}): ${problem}\n${state.doc.toString()}`
  }
  return null
}

const seeds = Number(process.env.MT_MD_FUZZ_SEEDS) || 40
const only = Number(process.env.MT_MD_FUZZ_SEED) || null

describe('Markdown layer: random editing', () => {
  it(`shows what a fresh read shows, through ${only ? `seed ${only}` : `${seeds} sessions`} of 60 random steps`, () => {
    for (let seed = only ?? 1; seed <= (only ?? seeds); seed++) expect(session(seed, 60)).toBeNull()
  }, 300000)
})
