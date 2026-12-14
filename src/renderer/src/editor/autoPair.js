// Pairs while typing: an opening bracket gets its closing one, `$` and `_`
// (where the language uses them as markers) get their partner, a closing
// character typed in front of the one already there goes over it, and
// Backspace between the two halves of an empty pair removes both.
//
// The first half of this file is the rules, which know nothing of the
// editor; the second applies them to it.

import { EditorView, keymap } from '@codemirror/view'
import { Prec } from '@codemirror/state'

const CLOSING_CHAR = { '{': '}', '[': ']', '(': ')', _: '_', $: '$' }

// `_` opens and closes emphasis with the same character. A run of `_` that ends at `end`
// (exclusive) closes when it follows the emphasised text; at the start of the text, after
// a space or after an opening bracket it opens.
const isClosingUnderscoreRun = (text, end) => {
  let before = end - 1
  while (before >= 0 && text[before] === '_') {
    before--
  }
  return before >= 0 && !/[\s([{]/.test(text[before])
}

// Whether `text[pos]` follows a `$` that is not escaped by an odd run of `\`.
const followsUnescapedDollar = (text, pos) => {
  if (text[pos - 1] !== '$') return false
  let slashes = 0
  while (text[pos - 2 - slashes] === '\\') slashes++
  return slashes % 2 === 0
}

/**
 * The closing character to put after the caret for the character just typed
 * (`text[offset - 1]`), or '' when it should not be paired.
 *
 * @param {string} text The line, with the typed character already in it.
 * @param {number} offset The caret offset, right after the typed character.
 * @param {object} options
 * @param {boolean} options.brackets Pair `(`, `[` and `{`.
 * @param {string} options.markers The markers to pair, of `_` and `$`.
 * @param {boolean} options.isLiteral The caret is in code or math, where `_` and `$` are not markers.
 */
export const closingCharToInsert = (text, offset, { brackets, markers, isLiteral }) => {
  const inputChar = text.charAt(offset - 1)
  const preInputChar = text.charAt(offset - 2)
  const postInputChar = text.charAt(offset)

  if (preInputChar === '\\') {
    return ''
  }
  // In front of existing text the closing half would only have to be deleted again, so
  // pair at the end of the text or before a space.
  const isBeforeText = /\S/.test(postInputChar)

  if (/[{[(]/.test(inputChar)) {
    if (!brackets || isBeforeText) {
      return ''
    }
    // `![alt]()` is a complete image, drawn as a picture at once. Leave the
    // source to be typed and closed by hand.
    if (inputChar === '(' && /!\[[^\]]*\]\($/.test(text.substring(0, offset))) {
      return ''
    }
    return CLOSING_CHAR[inputChar]
  }

  if (isLiteral || !markers.includes(inputChar)) {
    return ''
  }
  if (inputChar === '$') {
    // No pair right after a word or number (`5$`), nor right after another `$`,
    // which opens nothing there (the parser's rule): it closes `$$y$$` or makes `$$$$`.
    return isBeforeText || /[a-z0-9]/i.test(preInputChar) || followsUnescapedDollar(text, offset - 1) ? '' : '$'
  }
  if (inputChar === '_') {
    // No pair inside or after a word (`snake_case`), where the `_` closes or is literal.
    // Between the two halves of a pair just made (`_|_`) a second `_` makes the opening
    // marker `__`, so the closing one grows with it.
    if (isClosingUnderscoreRun(text, offset)) {
      return ''
    }
    return isBeforeText && postInputChar !== '_' ? '' : '_'
  }
  return ''
}

/**
 * Whether the character just typed (`text[offset - 1]`) is the closing half of a pair
 * whose partner already sits right after the caret, so that it should go over that
 * partner instead of being added in front of it.
 */
export const typesOverClosingChar = (text, offset, { brackets, markers }) => {
  const inputChar = text.charAt(offset - 1)
  if (inputChar !== text.charAt(offset)) {
    return false
  }
  if (/[}\])]/.test(inputChar)) {
    return brackets
  }
  if (inputChar === '$') {
    return markers.includes('$')
  }
  if (inputChar === '_') {
    return markers.includes('_') && isClosingUnderscoreRun(text, offset)
  }
  return false
}

/** Whether the caret at `offset` of `text` sits between the two halves of an empty pair. */
export const isInEmptyPair = (text, offset, { brackets, markers }) => {
  const opening = text.charAt(offset - 1)
  if (!opening || CLOSING_CHAR[opening] !== text.charAt(offset)) return false
  if (/[{[(]/.test(opening)) return brackets
  if (!markers.includes(opening)) return false
  // A mark that opens and closes with the same character: `$|$` is an empty
  // pair only when the first one opens. In `$a$|$b$` it closes.
  const lineStart = text.lastIndexOf('\n', offset - 2) + 1
  const before = text.slice(lineStart, offset - 1).split(opening).length - 1
  return before % 2 === 0
}

// --- In the editor ------------------------------------------------------------

/**
 * The extension that pairs while typing.
 *
 * @param {object} options
 * @param {boolean} options.brackets Pair `(`, `[` and `{`.
 * @param {string} options.markers The markers the language pairs, of `_` and `$`.
 * @param {(state: import('@codemirror/state').EditorState, pos: number) => boolean} [options.isLiteral]
 *   Whether `pos` is in code or math, where the markers are ordinary characters.
 */
export const autoPair = ({ brackets, markers, isLiteral = () => false }) => {
  if (!brackets && !markers) return []
  const options = { brackets, markers }

  const onInput = EditorView.inputHandler.of((view, from, to, typed) => {
    if (typed.length !== 1 || from !== to || view.composing) return false
    const { state } = view
    if (state.selection.ranges.length !== 1 || !state.selection.main.empty) return false
    const line = state.doc.lineAt(from)
    const offset = from - line.from + 1
    const text = line.text.slice(0, offset - 1) + typed + line.text.slice(offset - 1)

    if (typesOverClosingChar(text, offset, options)) {
      view.dispatch({ selection: { anchor: from + 1 }, scrollIntoView: true, userEvent: 'input.type' })
      return true
    }
    const closing = closingCharToInsert(text, offset, { ...options, isLiteral: isLiteral(state, from) })
    if (!closing) return false
    view.dispatch({
      changes: { from, insert: typed + closing },
      selection: { anchor: from + 1 },
      scrollIntoView: true,
      userEvent: 'input.type'
    })
    return true
  })

  const backspace = ({ state, dispatch }) => {
    const { main, ranges } = state.selection
    if (ranges.length !== 1 || !main.empty) return false
    const line = state.doc.lineAt(main.head)
    if (!isInEmptyPair(line.text, main.head - line.from, options)) return false
    dispatch(state.update({ changes: { from: main.head - 1, to: main.head + 1 }, scrollIntoView: true, userEvent: 'delete.backward' }))
    return true
  }

  return [onInput, Prec.high(keymap.of([{ key: 'Backspace', run: backspace }]))]
}
