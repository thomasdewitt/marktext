// The character-level matcher between the PDF's words and the LaTeX source
// (src/common/latex/syncMatch.js). The accuracy on real papers is measured by
// `npm run test:sync-accuracy`; these pin down the behaviour case by case.

import { describe, expect, it } from 'vitest'
import { align, contextAtSource, foldLatex, foldPlain, indexOf, locateOnPage, mapLine, PLACEHOLDER, positionOf, refineInSource } from '../../src/common/latex/syncMatch'

// The folded text with placeholders shown as •.
const folded = (text) => foldLatex(text).folded.replaceAll(PLACEHOLDER, '•').trim()

// A click context as the pane builds it: words of the printed text around the clicked one.
const click = (printed, word, offset = 0, reach = 15) => {
  const words = printed.split(/\s+/).filter(Boolean)
  const index = words.indexOf(word)
  if (index === -1) throw new Error(`no "${word}" in the printed text`)
  return { word, offset, before: words.slice(Math.max(0, index - reach), index), after: words.slice(index + 1, index + 1 + reach) }
}

// The source around an answer, with | at the caret.
const at = (text, answer) => {
  const i = indexOf(text, answer)
  return text.slice(Math.max(0, i - 12), i) + '|' + text.slice(i, i + 12)
}

describe('foldPlain', () => {
  it('lowercases, strips accents, and turns everything that is not a letter or digit into one space', () => {
    expect(foldPlain('Grüße, “Naïve” café—x').folded).toBe('gruße naive cafe x')
    const { folded: f, origin } = foldPlain('A-b')
    expect(f).toBe('a b')
    expect(origin).toEqual([0, 2, 2])
  })
})

describe('foldLatex', () => {
  it('drops comments and markup and keeps the printed words, each mapped back to the source', () => {
    const text = 'Clouds \\emph{have} edges. % not printed\nNext line.'
    const fold = foldLatex(text)
    expect(fold.folded.trim()).toBe('clouds have edges next line')
    const h = fold.folded.indexOf('have')
    expect(text.slice(fold.origin[h], fold.originEnd[h + 3])).toBe('have')
  })

  it('stands a placeholder for generated text, with what a click on it means', () => {
    const text = 'As shown \\citep[p.~3]{dewitt2024, garrett2018} in Sect.~\\ref{sec:a}.'
    const fold = foldLatex(text)
    expect(fold.folded.replaceAll(PLACEHOLDER, '•').trim()).toBe('as shown • in sect •')
    const [cite, ref] = [...fold.placeholders.values()]
    expect(cite.kind).toBe('cite')
    expect(cite.keys.map((k) => text.slice(k.start, k.end))).toEqual(['dewitt2024', 'garrett2018'])
    expect(ref.kind).toBe('ref')
    expect(text.slice(ref.target).startsWith('sec:a')).toBe(true)
  })

  it('reads math as its letters, with an equation number at the end of a numbered display', () => {
    expect(folded('The field $f(x) = x^{H}$ is rough.')).toBe('the field f x xh is rough')
    expect(folded('\\begin{equation}\n E = mc^2 \\label{eq:e}\n\\end{equation}')).toBe('e mc2 •')
    expect(folded('\\begin{equation*} E = mc^2 \\end{equation*}')).toBe('e mc2')
    expect(folded('\\begin{align} a &= b \\\\ c &= d \\nonumber \\end{align}')).toBe('a b • c d')
    expect(folded('Greek $\\alpha + \\beta$ and $\\sin x$.')).toBe('greek α β and sin x')
  })

  it('reads accents, named symbols and the title block', () => {
    expect(folded("caf\\'e na\\\"ive \\c{c}a")).toBe('cafe naive ca')
    expect(folded('\\documentclass{article}\\usepackage{amsmath}\\title{My Title}\\author{A. B\\thanks{Utah}}\\begin{document}\\maketitle Body.\\end{document}')).toBe(
      'my title a b • utah body'
    )
    expect(folded('\\Author[1]{DeWitt}{Thomas}\\affil[1]{University of Utah}')).toBe('dewitt thomas university of utah')
  })

  it('marks sections, captions, footnotes and figures, and prints nothing for silent commands', () => {
    const fold = foldLatex('\\section{Scale}\\label{s} Text\\footnote{Small.} \\begin{figure}\\includegraphics[width=3cm]{a.pdf}\\caption{Sizes.}\\end{figure}\\vspace{2em}')
    expect(fold.folded.replaceAll(PLACEHOLDER, '•').trim()).toBe('• scale text • small • sizes')
    expect([...fold.placeholders.values()].map((p) => p.kind)).toEqual(['section', 'footnote', 'caption'])
    expect(fold.spans.map((s) => s.kind)).toEqual(['heading', 'footnote', 'graphic', 'caption', 'env'])
  })

  it('folds a 100 000-character document in well under the click budget', () => {
    const text = 'A sentence with $x^2$ math and a \\cite{key} citation. %c\n'.repeat(1800)
    const t = performance.now()
    foldLatex(text)
    expect(performance.now() - t).toBeLessThan(80)
  })
})

describe('align', () => {
  it('finds the query in the source and pairs its characters', () => {
    const r = align('cloud sizes', 'the cloud sizes are', 0, 19)
    expect(r.sStart).toBe(4)
    expect(r.pairs.get(0)).toEqual({ j: 4, how: 'match' })
  })

  it('lets a placeholder absorb the generated text it stands for', () => {
    const s = `as shown ${PLACEHOLDER} in`
    const r = align('as shown dewitt et al 2024 in', s, 0, s.length)
    expect(r.pairs.get(s.indexOf(PLACEHOLDER) > 0 ? 9 : 0).how).toBe('absorbed')
  })
})

describe('refineInSource', () => {
  const SOURCE = [
    '\\section{Introduction}', // 1
    'The cloud feedback remains the most uncertain component of the climate system \\citep{ipcc6, ceppi2017}.', // 2
    'Clouds are scale invariant over many decades of scale, from metres to thousands of kilometres.', // 3
    'The energy is', // 4
    '\\begin{equation}', // 5
    '  E = mc^2 \\label{eq:e}', // 6
    '\\end{equation}', // 7
    'which is famous\\footnote{Einstein, 1905.} and short.', // 8
    '\\begin{figure}', // 9
    '\\includegraphics[width=5cm]{sizes.pdf}', // 10
    '\\caption{Cloud sizes follow a power law.}', // 11
    '\\end{figure}', // 12
    'Clouds are scale invariant again here, but this paragraph is another one.' // 13
  ].join('\n')
  const PRINTED =
    '1 Introduction The cloud feedback remains the most uncertain component of the climate system (Arias et al., 2021; Ceppi et al., 2017). ' +
    'Clouds are scale invariant over many decades of scale, from metres to thousands of kilometres. The energy is E = mc2 (1) which is famous1 and short.'

  it('puts the caret between the two characters clicked', () => {
    const answer = refineInSource(SOURCE, 2, click(PRINTED, 'uncertain', 2))
    expect(answer).toMatchObject({ line: 2, exact: true, kind: 'text' })
    expect(at(SOURCE, answer)).toBe(' the most un|certain comp')
  })

  it('puts a click at a word’s end after its last letter, not past the punctuation', () => {
    const answer = refineInSource(SOURCE, 3, click(PRINTED, 'kilometres.', 10))
    expect(at(SOURCE, answer)).toBe('f kilometres|.\nThe energy')
  })

  it('puts a click right before a letter after punctuation inside a word before that letter', () => {
    // "1005.|7": not after the 5, where the same two digits also meet.
    const source = 'with $c_p = \\SI{1005.7}{J\\,kg^{-1}}$ the isobaric specific heat of dry air at constant pressure.'
    const answer = refineInSource(source, 1, { word: '1005.7', offset: 5, before: ['with', 'cp', '='], after: ['J', 'kg−1', 'the', 'isobaric', 'specific', 'heat'] })
    expect(at(source, answer)).toBe(' = \\SI{1005.|7}{J\\,kg^{-1')
  })

  it('takes the citation key that holds the clicked author or year', () => {
    const answer = refineInSource(SOURCE, 2, click(PRINTED, 'Ceppi', 0))
    expect(answer.kind).toBe('cite')
    expect(at(SOURCE, answer)).toBe('itep{ipcc6, |ceppi2017}.\n')
  })

  it('takes an equation number to its environment', () => {
    const answer = refineInSource(SOURCE, 7, click(PRINTED, '(1)', 1))
    expect(answer).toMatchObject({ line: 5, column: 0, kind: 'eqnum' })
  })

  it('finds math by its letters', () => {
    const answer = refineInSource(SOURCE, 6, click(PRINTED, 'mc2', 1))
    expect(answer.kind).toBe('math')
    expect(at(SOURCE, answer)).toBe('ion}\n  E = m|c^2 \\label{e')
  })

  it('takes a footnote mark to its \\footnote', () => {
    const answer = refineInSource(SOURCE, 8, click(PRINTED, 'famous1', 6))
    expect(answer.kind).toBe('footnote')
    expect(at(SOURCE, answer)).toBe('ch is famous|\\footnote{Ei')
  })

  it('finds caption text in its \\caption, and text inside a figure at its \\includegraphics', () => {
    const caption = refineInSource(SOURCE, 11, click('Figure 1. Cloud sizes follow a power law.', 'power', 0))
    expect(at(SOURCE, caption)).toBe('es follow a |power law.}\n')
    const figure = refineInSource(SOURCE, 11, { word: 'km', offset: 0, before: ['10'], after: [], figure: true })
    expect(figure).toMatchObject({ line: 10, column: 0, kind: 'figure', exact: true })
  })

  it('settles a phrase that occurs twice by the line SyncTeX names', () => {
    const printed = 'Clouds are scale invariant again here, but this paragraph is another one.'
    const answer = refineInSource(SOURCE, 13, click(printed, 'invariant', 0, 3))
    expect(answer.line).toBe(13)
    const first = refineInSource(SOURCE, 3, click(PRINTED, 'invariant', 0, 3))
    expect(first.line).toBe(3)
  })

  it('falls back to the line SyncTeX names when the words are not there', () => {
    expect(refineInSource(SOURCE, 3, click('quantum chromodynamics on a lattice with gauge fields', 'lattice'))).toEqual({ line: 3, column: 0, exact: false, kind: 'line' })
    expect(refineInSource(SOURCE, 6, null)).toEqual({ line: 6, column: 2, exact: false, kind: 'line' })
  })

  it('answers a reference-list click from its .bib entry alone', () => {
    const bib = [
      '@article{garrett2018,', // 1
      '  author = {Garrett, Timothy J. and Glenn, Ian B.},', // 2
      '  title = {Cloud sizes and edges},', // 3
      '  year = {2018}', // 4
      '}', // 5
      '@article{dewitt2024,', // 6
      '  author = {DeWitt, Thomas D. and Garrett, Timothy J.},', // 7
      '  title = {Using cloud sizes to measure cloud edges},', // 8
      '  journal = {ACP},', // 9
      '  year = {2024}', // 10
      '}' // 11
    ].join('\n')
    // The printed neighbours of the first author are the previous reference's.
    const printed = 'Garrett, T. J. and Glenn, I. B.: Cloud sizes and edges, 2018. DeWitt, T. D. and Garrett, T. J.: Using cloud sizes to measure cloud edges, ACP, 2024.'
    const author = refineInSource(bib, 6, click(printed, 'DeWitt,', 2))
    expect(at(bib, author)).toBe('author = {De|Witt, Thomas')
    // The year: printed last here, a field of its own in the .bib.
    const year = refineInSource(bib, 6, click(printed, '2024.', 2))
    expect(at(bib, year)).toBe('  year = {20|24}\n}')
  })

  it('answers in a few milliseconds once the source is folded', () => {
    const text = (SOURCE + '\n').repeat(200)
    refineInSource(text, 2, click(PRINTED, 'uncertain', 2))
    const t = performance.now()
    for (let n = 0; n < 20; n++) refineInSource(text, 2 + 13 * n, click(PRINTED, 'decades', 3))
    expect((performance.now() - t) / 20).toBeLessThan(25)
  })
})

describe('contextAtSource', () => {
  const text = 'Clouds have edges \\cite{dewitt2024} that are fractal.\nA second line.'

  it('gives the folded words around a source position, and the offset in the word', () => {
    const context = contextAtSource(text, { line: 1, column: 9 })
    expect(context.word).toBe('have')
    expect(context.offset).toBe(2)
    expect(context.before).toEqual(['clouds'])
    expect(context.after.slice(0, 4)).toEqual(['edges', PLACEHOLDER, 'that', 'are'])
  })

  it('takes a position right before a letter after punctuation as that letter’s word', () => {
    // Before the "f" of "(fractal": the start of "fractal", not the end of "are".
    const context = contextAtSource('Clouds are (fractal) things.', { line: 1, column: 12 })
    expect(context).toMatchObject({ word: 'fractal', offset: 0, before: ['clouds', 'are'] })
  })

  it('gives the placeholder as the word inside a citation key', () => {
    const context = contextAtSource(text, { line: 1, column: 27 })
    expect(context.word).toBe(PLACEHOLDER)
  })
})

describe('locateOnPage', () => {
  // Page words as pageWords gives them: 5 points a character, 3 between words.
  const wordsOf = (line, y = 100, page = 1) => {
    let x = 72
    return line.split(' ').map((text) => {
      const edges = [...text].map((_, i) => x + 5 * i).concat(x + 5 * text.length)
      const word = { text, x, y, width: 5 * text.length, height: 10, baseline: y + 7.5, edges, page }
      x += 5 * text.length + 3
      return word
    })
  }

  it('finds the word and the caret x of a source position on the page', () => {
    const words = wordsOf('Clouds have edges (DeWitt et al., 2024) that are fractal.')
    const text = 'Clouds have edges \\cite{dewitt2024} that are fractal.'
    const box = locateOnPage(words, contextAtSource(text, { line: 1, column: 9 }))
    expect(words[box.index].text).toBe('have')
    expect(box.caret).toBe(words[box.index].edges[2])
    expect(box).toMatchObject({ page: 1, x: words[box.index].x, width: words[box.index].width })
  })

  it('keeps to the words near the boxes when the phrase occurs twice', () => {
    const words = [...wordsOf('the same phrase again', 100), ...wordsOf('filler words between them', 200), ...wordsOf('the same phrase again', 300)]
    const context = { word: 'phrase', offset: 0, before: ['the', 'same'], after: ['again'] }
    const box = locateOnPage(words, context, [{ page: 1, x: 72, y: 296, width: 200, height: 14 }])
    expect(box.y).toBe(300)
  })

  it('gives null when the words are not on the page', () => {
    expect(locateOnPage(wordsOf('entirely different text'), { word: 'clouds', offset: 0, before: ['scale'], after: ['invariant'] })).toBeNull()
  })
})

describe('positionOf and indexOf', () => {
  it('convert between an index and a line and column', () => {
    const text = 'ab\ncd\n'
    expect(positionOf(text, 4)).toEqual({ line: 2, column: 1 })
    expect(indexOf(text, { line: 2, column: 1 })).toBe(4)
  })
})

describe('mapLine', () => {
  const built = ['one', 'two', 'three', 'four', 'five', 'six'].join('\n')

  it('keeps a line where nothing changed above it', () => {
    expect(mapLine(built, built, 4)).toBe(4)
    expect(mapLine(built, built.replace('five', 'FIVE'), 3)).toBe(3)
  })

  it('follows a line moved by lines added or removed above it', () => {
    const live = ['one', 'new a', 'new b', 'two', 'three', 'four', 'five', 'six'].join('\n')
    expect(mapLine(built, live, 4)).toBe(6)
    expect(mapLine(live, built, 6)).toBe(4)
    expect(mapLine(live, built, 1)).toBe(1)
    const shorter = ['one', 'four', 'five', 'six'].join('\n')
    expect(mapLine(built, shorter, 5)).toBe(3)
  })

  it('maps an edited line to its new self, between the same neighbours', () => {
    const live = ['zero', 'one', 'two', 'THREE, rewritten', 'four', 'five', 'six'].join('\n')
    expect(mapLine(built, live, 3)).toBe(4)
    expect(mapLine(live, built, 4)).toBe(3)
  })

  it('maps a removed line to the line after the one above it', () => {
    const live = ['one', 'two', 'four', 'five', 'six'].join('\n')
    expect(mapLine(built, live, 3)).toBe(3)
  })

  it('handles edits in several places at once', () => {
    const live = ['added', 'one', 'two', 'three', 'four', 'inserted', 'five', 'six', 'appended'].join('\n')
    expect(mapLine(built, live, 2)).toBe(3)
    expect(mapLine(built, live, 5)).toBe(7)
    expect(mapLine(live, built, 7)).toBe(5)
  })

  it('keeps the answer inside the text', () => {
    expect(mapLine(built, 'one', 6)).toBe(1)
    expect(mapLine(built, built, 99)).toBe(6)
    expect(mapLine(built, '', 3)).toBe(1)
  })

  it('maps a long document with an edit in a few milliseconds', () => {
    const lines = Array.from({ length: 3000 }, (_, k) => `line ${k} of the paper`)
    const live = [...lines.slice(0, 100), 'a new paragraph', ...lines.slice(100, 2000), ...lines.slice(2001)]
    const t = performance.now()
    expect(mapLine(lines.join('\n'), live.join('\n'), 1500)).toBe(1501)
    expect(mapLine(lines.join('\n'), live.join('\n'), 2500)).toBe(2500)
    expect(performance.now() - t).toBeLessThan(200)
  })
})
