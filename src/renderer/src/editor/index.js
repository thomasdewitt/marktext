// The editor: one CodeMirror 6 view over the text of a file.
//
// The document in the view is the file's text, character for character.
// Nothing is parsed into another form and written back, so saving can only
// write what was typed. What makes a `.tex` or `.md` read as formatted text
// is a language layer (languages/), which decorates the source and never
// changes it.

import { Annotation, Compartment, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'
import { indentUnit } from '@codemirror/language'
import { Decoration, EditorView, drawSelection, keymap } from '@codemirror/view'
import { copyLineDown, defaultKeymap, deleteLine, history, historyKeymap, indentWithTab, redo, selectAll, undo } from '@codemirror/commands'
import { diff } from '@codemirror/merge'
import { find, findExtension, findState, findStep, markMatches, replace } from './find'
import { lineKeys } from './lineKeys'
import { pointerWhileTyping } from './pointerWhileTyping'
import { theme } from './theme'
import { toOffset, toPosition } from './positions'

const FLASH_MS = 1400
const IS_MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

// Marks a change that came from outside the editor (the file was reloaded),
// which is not an edit to report.
const external = Annotation.define()

// Where a jump landed, tinted for a moment: its line, or just its word (a
// paragraph written on one line is too much to tint for a jump to one
// character of it). The effect's value is { from, to } for a word, { from }
// for a line, or null to clear.
const setFlash = StateEffect.define()
const flashLine = Decoration.line({ class: 'mt-flash' })
const flashWord = Decoration.mark({ class: 'mt-flash' })
const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setFlash)) continue
      const place = effect.value
      if (place === null) value = Decoration.none
      else if (place.to > place.from) value = Decoration.set([flashWord.range(place.from, place.to)])
      else value = Decoration.set([flashLine.range(place.from)])
    }
    return value
  },
  provide: (field) => EditorView.decorations.from(field)
})

/** How wide a tab character is drawn, and how many spaces the Tab key indents by. */
// After setState CodeMirror starts from fresh line height estimates, and its
// first measurement lets those estimates overwrite the heights it has just
// read from lines whose height differs from a plain line's (the gap after a
// paragraph, a heading): the editor then places clicks and the caret by the
// estimates until the text height changes. One more measurement of the
// content, once that first one is done, puts the real heights back.
// (mustMeasureContent is CodeMirror's own flag for this, not public API.)
const measureAgain = (view) =>
  view.requestMeasure({
    read() {},
    write() {
      view.viewState.mustMeasureContent = true
      view.requestMeasure()
    }
  })

// After a scroll into text it has not drawn before, CodeMirror draws lines,
// measures them, and moves the viewport by what it learned, up to five times.
// Lines here change height a good deal once drawn (markup hides, formulas
// render), and a fast scroll through a long paper can need more rounds than
// that (seen under Electron 44 with a 117 KB .tex). CodeMirror then stops
// with its viewport ahead of the lines it has drawn: a stretch of the page
// stays blank until the next scroll, and a click there throws inside its
// mouse handler. So after each scroll the measuring goes on, a frame at a
// time, until the viewport holds still; and a click that comes before it has
// is dropped, not passed on to throw.
const settleKey = {}
const settle = (view, round = 0) => {
  let settled = false
  // CodeMirror reads a request only once the viewport has stopped moving.
  view.requestMeasure({ key: settleKey, read: () => (settled = true) })
  requestAnimationFrame(() => {
    if (!settled && round < 30) settle(view, round + 1)
  })
}
const settledScroll = [
  EditorView.domEventObservers({
    scroll(_event, view) {
      // After CodeMirror's own measurement for this scroll, which would cancel the request.
      queueMicrotask(() => settle(view))
    }
  }),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      try {
        view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false)
        return false
      } catch (error) {
        settle(view)
        return true
      }
    }
  })
]

export const tabWidth = (size) => [EditorState.tabSize.of(size), indentUnit.of(' '.repeat(size))]

/**
 * Make an editor inside `parent`.
 *
 * @param {object} options
 * @param {HTMLElement} options.parent
 * @param {string} [options.text]
 * @param {import('@codemirror/state').Extension} [options.language] A language layer, or nothing for plain text.
 * @param {() => void} [options.onChange] Called after each edit. Read `text()` when the text is needed;
 *   it is not passed, so that typing in a long file does not copy the file on every key.
 * @param {(position: {line: number, column: number}, state: EditorState) => void} [options.onCaret]
 *   Called when the caret or the selection moves, with the caret's place and the editor's state.
 * @param {(position: {line: number, column: number}) => void} [options.onModClick] Called for a click with
 *   Cmd (macOS) or Ctrl held, with the place clicked: "show me this in the preview". Such a click does
 *   nothing else.
 * @param {() => void} [options.onScroll] Called when the text is scrolled.
 * @param {boolean} [options.readOnly] A text to read and copy from, with no caret.
 */
export const createEditor = ({ parent, text = '', language = null, onChange, onCaret, onModClick, onScroll, readOnly = false }) => {
  const languageSlot = new Compartment()
  const comparisonSlot = new Compartment()
  let flashTimer = null

  const makeState = (doc, languageLayer) =>
    EditorState.create({
      doc,
      extensions: [
        readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : history(),
        drawSelection(),
        EditorView.lineWrapping,
        lineKeys,
        // macOS hides it itself, and the class restyles every element of the page,
        // which held up the first key by some 50 ms with a PDF beside the text.
        process.platform === 'darwin' ? [] : pointerWhileTyping,
        settledScroll,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        theme,
        flashField,
        findExtension(),
        EditorView.domEventHandlers({
          mousedown(event, view) {
            const mod = IS_MAC ? event.metaKey : event.ctrlKey
            if (!onModClick || !mod || event.button !== 0 || event.shiftKey || event.altKey) return false
            const offset = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (offset === null) return false
            event.preventDefault()
            onModClick(toPosition(view.state.doc, offset))
            return true
          }
        }),
        languageSlot.of(languageLayer || []),
        comparisonSlot.of([]),
        EditorView.updateListener.of((update) => {
          if (onChange && update.docChanged && update.transactions.some((tr) => !tr.annotation(external))) {
            onChange()
          }
          if (onCaret && (update.selectionSet || update.docChanged)) {
            onCaret(toPosition(update.state.doc, update.state.selection.main.head), update.state)
          }
        })
      ]
    })

  const view = new EditorView({ parent, state: makeState(text, language) })
  if (onScroll) view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

  return {
    view,

    /** The text as it would be saved. */
    text: () => view.state.doc.toString(),

    /**
     * Replace the whole text (the file changed on disk). Not reported as an edit,
     * and not an undo step: undo goes on to the last thing typed. Only what
     * differs is replaced, so the caret, the scroll position and the undo
     * history stay with the text they belong to.
     */
    setText(next) {
      const changes = diff(view.state.doc.toString(), next, { scanLimit: 500, timeout: 200 }).map(
        ({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: next.slice(fromB, toB) })
      )
      view.dispatch({
        changes,
        annotations: [external.of(true), Transaction.addToHistory.of(false)]
      })
    },

    setLanguage(next) {
      view.dispatch({ effects: languageSlot.reconfigure(next || []) })
    },

    /** What marks the differences to another version (compare.js, which sets it), or [] for none. */
    setComparison(next) {
      view.dispatch({ effects: comparisonSlot.reconfigure(next) })
    },

    /**
     * Show another document in this editor, with a fresh undo history.
     * To come back to the one showing now, take a `snapshot()` first.
     */
    open(nextText, nextLanguage = null) {
      view.setState(makeState(nextText, nextLanguage))
      measureAgain(view)
    },

    /** The document as it is now: text, selection, undo history and scroll position. */
    snapshot() {
      // Without the tint of a jump, which would never fade in a document put away.
      clearTimeout(flashTimer)
      if (view.state.field(flashField).size) view.dispatch({ effects: setFlash.of(null) })
      // Compared or not is for whoever shows it again to say.
      view.dispatch({ effects: comparisonSlot.reconfigure([]) })
      return { state: view.state, scroll: view.scrollSnapshot() }
    },

    /** Show a document again as a `snapshot()` left it. */
    restore({ state, scroll }) {
      view.setState(state)
      measureAgain(view)
      view.dispatch({ effects: scroll })
    },

    /** How far the text is scrolled, in pixels. */
    scrollTop: () => view.scrollDOM.scrollTop,

    /** The number of the line drawn `below` pixels under the top edge of the view. */
    lineAtTop(below = 0) {
      const height = view.scrollDOM.getBoundingClientRect().top + below - view.documentTop
      return view.state.doc.lineAt(view.lineBlockAtHeight(height).from).number
    },

    /** Where the caret is: { line, column }. */
    caret: () => toPosition(view.state.doc, view.state.selection.main.head),

    /**
     * Put the caret at a position, bring it into view and take the focus.
     *
     * @param {{line: number, column?: number}} position
     * @param {object} [options]
     * @param {false | 'line' | 'word'} [options.flash] Tint the line, or the word at the position
     *   (the line when there is no word there), for a moment.
     * @param {{line: number, column?: number}} [options.end] Select from the position to there.
     * @param {number} [options.top] Bring the position this many pixels below the top of the
     *   view, as far as the document's length allows, instead of to the middle.
     */
    goTo(position, { flash = false, end = null, top = null } = {}) {
      const offset = toOffset(view.state.doc, position)
      const effects = [
        top === null
          ? EditorView.scrollIntoView(offset, { y: 'center' })
          : EditorView.scrollIntoView(offset, { y: 'start', yMargin: top })
      ]
      if (flash) {
        const word = flash === 'word' ? view.state.wordAt(offset) : null
        effects.push(setFlash.of(word ? { from: word.from, to: word.to } : { from: view.state.doc.lineAt(offset).from }))
      }
      view.dispatch({ selection: { anchor: offset, head: end ? toOffset(view.state.doc, end) : offset }, effects })
      view.focus()
      if (flash) {
        clearTimeout(flashTimer)
        flashTimer = setTimeout(() => view.dispatch({ effects: setFlash.of(null) }), FLASH_MS)
      }
    },

    /**
     * Run a command of a language layer (a Format or Paragraph menu item)
     * and keep the focus in the text.
     * @returns {boolean} Whether the command did anything.
     */
    run(command) {
      const done = command(view)
      view.focus()
      return done
    },

    // What the Edit menu's items do here.
    undo: () => undo(view),
    redo: () => redo(view),
    selectAll: () => selectAll(view),
    duplicateLines: () => copyLineDown(view),
    deleteLines: () => deleteLine(view),

    // What the find bar asks for (see find.js).
    /** The editor's state, for a language layer's questions about it. */
    state: () => view.state,

    /** The selected text; '' with nothing selected. */
    selectedText: () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    find: (value, options) => find(view, value, options),
    markMatches: (value, options) => markMatches(view, value, options),
    findStep: (direction) => findStep(view, direction),
    replace: (replacement, options) => replace(view, replacement, options),
    findState: () => findState(view),

    focus: () => view.focus(),

    destroy() {
      clearTimeout(flashTimer)
      view.destroy()
    }
  }
}
