// Moving and deleting by word beside hidden marks (languages/words.js), in
// both layers: the marks of a span go with the word they touch, a word
// deletion takes a span's marks only with all of its text, and the marks of a
// span the caret is inside are characters like any other.

import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { hideableMarks as markdownMarks } from '@/editor/languages/markdown/decorations'
import { hideableMarks as latexMarks, latex } from '@/editor/languages/latex'
import { markdown } from '@/editor/languages/markdown'
import { wordCommands } from '@/editor/languages/words'
import { randomMarkdown, rng } from '../fuzz/markdownGen.mjs'
import { mdState, parsed, withCaret } from './markdownHelpers'

const md = wordCommands(markdownMarks)
const tex = wordCommands(latexMarks)

/** A LaTeX state from text with | at the caret, or «…| around a selection. */
const texState = (text) => {
  const anchor = text.indexOf('«')
  const plain = text.replace('«', '')
  const head = plain.indexOf('|')
  const doc = plain.replace('|', '')
  return EditorState.create({ doc, extensions: latex(), selection: EditorSelection.range(anchor < 0 ? head : anchor, head) })
}

/** The text after a command, with | at the caret (« at the anchor); the transaction too. */
const apply = (command, state) => {
  let tr = null
  const applied = command({ state, dispatch: (transaction) => (tr = transaction) })
  if (!applied) return { text: null, tr: null }
  return { text: withCaret(tr.state), tr }
}
const after = (command, text) => apply(command, mdState(text)).text
const afterTex = (command, text) => apply(command, texState(text)).text

describe('Markdown: words beside hidden marks', () => {
  it('Ctrl+Backspace after a bold word, and Ctrl+Delete before one, take the word with its marks', () => {
    expect(after(md.deleteWordBackward, 'Some **bold** |words.')).toBe('Some |words.')
    expect(after(md.deleteWordBackward, 'Some **bold**| words.')).toBe('Some | words.')
    expect(after(md.deleteWordForward, 'Some| **bold** words.')).toBe('Some| words.')
    expect(after(md.deleteWordForward, 'Some |**bold** words.')).toBe('Some | words.')
  })

  it('takes the marks of a span only with all of its text', () => {
    expect(after(md.deleteWordBackward, 'A **bold words**| next')).toBe('A **bold |** next')
    expect(after(md.deleteWordForward, 'A |**bold words** next')).toBe('A |** words** next')
    expect(after(md.deleteWordBackward, 'See [the paper](https://x.org)| now.')).toBe('See [the |](https://x.org) now.')
    expect(after(md.deleteWordBackward, 'See [site](https://x.org)| now.')).toBe('See | now.')
    expect(after(md.deleteWordBackward, 'cost 5\\*| more')).toBe('cost 5| more')
  })

  it('crosses a bold word, a link and an inline tag in one press, stopping outside their marks', () => {
    expect(after(md.cursorWordRight, 'Some| **bold** words.')).toBe('Some **bold**| words.')
    expect(after(md.cursorWordLeft, 'Some **bold**| words.')).toBe('Some |**bold** words.')
    expect(after(md.cursorWordRight, 'x| [site](https://x.org) y')).toBe('x [site](https://x.org)| y')
    expect(after(md.cursorWordLeft, 'x <u>under</u>| y')).toBe('x |<u>under</u> y')
    expect(after(md.cursorWordRight, 'a**b**|c d')).toBe('a**b**c| d')
  })

  it('stops before the marks that open the next word, and after those that close the last', () => {
    expect(after(md.cursorWordRight, 'a|.**b** c')).toBe('a.|**b** c')
    expect(after(md.cursorWordRight, 'a.|**b** c')).toBe('a.**b**| c')
    expect(after(md.cursorWordLeft, 'a **b**.| c')).toBe('a **b**|. c')
  })

  it('extends a selection by the same words', () => {
    expect(after(md.selectWordRight, 'Some| **bold** words.')).toBe('Some« **bold**| words.')
    expect(after(md.selectWordLeft, 'Some **bold**| words.')).toBe('Some |**bold**« words.')
  })

  it("treats the marks of a span the caret is inside, and a heading's #s, as characters", () => {
    expect(after(md.deleteWordBackward, 'Some **bo|ld** words.')).toBe('Some **|ld** words.')
    expect(after(md.cursorWordRight, 'Some **bo|ld** words.')).toBe('Some **bold|** words.')
    expect(after(md.deleteWordBackward, '## Title|')).toBe('## |')
    expect(after(md.deleteWordBackward, '## |Title')).toBe('|Title')
  })

  it('takes a selection as it is, through the editor’s own command', () => {
    expect(apply(md.deleteWordBackward, mdState('a «b| c', { bar: false, caret: [2, 3] })).text).toBeNull()
  })

  it('never deletes a mark of a span whose text stays, nor leaves the caret between the characters of a mark', () => {
    const commands = Object.entries(md)
    const seeds = Number(process.env.MT_MD_FUZZ_SEEDS || 200)
    for (let seed = 1; seed <= seeds; seed++) {
      const doc = randomMarkdown(seed, { footnote: true })
      const r = rng(seed)
      const head = r.int(0, doc.length)
      const [name, command] = r.pick(commands)
      const state = parsed(EditorState.create({ doc, selection: EditorSelection.cursor(head), extensions: markdown() }))
      const { tr } = apply(command, state)
      const where = `seed ${seed}, ${name} from ${head}`
      expect(tr, where).not.toBeNull()
      const marks = markdownMarks(state, 0, doc.length).filter(({ whole }) => whole && !(whole[0] < head && head < whole[1]))
      const deleted = (from, to) => to > from && tr.changes.mapPos(from, 1) === tr.changes.mapPos(to, -1)
      for (const mark of marks) {
        // A mark between its own characters would split it.
        const newHead = tr.state.selection.main.head
        if (tr.docChanged) {
          if (!deleted(mark.from, mark.to)) continue
          const own = marks.filter((other) => other.whole[0] === mark.whole[0] && other.whole[1] === mark.whole[1])
          let at = mark.whole[0]
          for (const other of own) {
            expect(at >= other.from || deleted(at, other.from), `${where}: text kept beside a deleted mark at ${mark.from}`).toBe(true)
            at = Math.max(at, other.to)
          }
          expect(at >= mark.whole[1] || deleted(at, mark.whole[1]), `${where}: text kept beside a deleted mark at ${mark.from}`).toBe(true)
        } else {
          expect(mark.from < newHead && newHead < mark.to, `${where}: caret at ${newHead} inside ${mark.from}-${mark.to}`).toBe(false)
        }
      }
    }
  })
})

describe('LaTeX: words beside hidden marks', () => {
  it('Ctrl+Backspace after a bold word, and Ctrl+Delete before one, take the word with its command', () => {
    expect(afterTex(tex.deleteWordBackward, 'Some \\textbf{bold} |words.')).toBe('Some |words.')
    expect(afterTex(tex.deleteWordForward, 'Some| {\\em bold} words.')).toBe('Some| words.')
    expect(afterTex(tex.deleteWordBackward, 'cost 5\\%| more')).toBe('cost 5| more')
  })

  it('keeps an \\href while a word of its text stays, and crosses it in one press', () => {
    expect(afterTex(tex.deleteWordBackward, 'see \\href{https://x.org}{the site}| now')).toBe('see \\href{https://x.org}{the |} now')
    expect(afterTex(tex.deleteWordBackward, 'see \\href{https://x.org}{site}| now')).toBe('see | now')
    expect(afterTex(tex.cursorWordLeft, 'see \\href{https://x.org}{site}| now')).toBe('see |\\href{https://x.org}{site} now')
    expect(afterTex(tex.cursorWordRight, 'see| \\href{https://x.org}{site} now')).toBe('see \\href{https://x.org}{site}| now')
  })

  it("treats a heading's command, citations and a span the caret is inside as characters", () => {
    expect(afterTex(tex.deleteWordBackward, '\\section{Title}|')).toBe('\\section{Title|')
    expect(afterTex(tex.deleteWordBackward, 'see \\cite{a}|')).toBe('see \\cite{a|')
    expect(afterTex(tex.cursorWordRight, '\\emph{bo|ld} x')).toBe('\\emph{bold|} x')
  })
})
