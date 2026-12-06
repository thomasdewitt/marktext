// The editor: one CodeMirror 6 view over the text of a file.
//
// The document in the view is the file's text, character for character.
// Nothing is parsed into another form and written back, so saving can only
// write what was typed. What makes a `.tex` or `.md` read as formatted text
// is a language layer (languages/), which decorates the source and never
// changes it.

import { Annotation, Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, drawSelection, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, selectAll, undo } from '@codemirror/commands'
import { theme } from './theme'
import { toOffset, toPosition } from './positions'

const FLASH_MS = 1400

// Marks a change that came from outside the editor (the file was reloaded),
// which is not an edit to report.
const external = Annotation.define()

// The line a jump landed on, tinted for a moment.
const setFlash = StateEffect.define()
const flashLine = Decoration.line({ class: 'mt-flash' })
const flashField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (effect.is(setFlash)) {
        value = effect.value === null ? Decoration.none : Decoration.set([flashLine.range(effect.value)])
      }
    }
    return value
  },
  provide: (field) => EditorView.decorations.from(field)
})

/**
 * Make an editor inside `parent`.
 *
 * @param {object} options
 * @param {HTMLElement} options.parent
 * @param {string} [options.text]
 * @param {import('@codemirror/state').Extension} [options.language] A language layer, or nothing for plain text.
 * @param {() => void} [options.onChange] Called after each edit. Read `text()` when the text is needed;
 *   it is not passed, so that typing in a long file does not copy the file on every key.
 * @param {(position: {line: number, column: number}) => void} [options.onCaret] Called when the caret moves.
 */
export const createEditor = ({ parent, text = '', language = null, onChange, onCaret }) => {
  const languageSlot = new Compartment()
  let flashTimer = null

  const makeState = (doc, languageLayer) =>
    EditorState.create({
      doc,
      extensions: [
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        theme,
        flashField,
        languageSlot.of(languageLayer || []),
        EditorView.updateListener.of((update) => {
          if (onChange && update.docChanged && update.transactions.some((tr) => !tr.annotation(external))) {
            onChange()
          }
          if (onCaret && (update.selectionSet || update.docChanged)) {
            onCaret(toPosition(update.state.doc, update.state.selection.main.head))
          }
        })
      ]
    })

  const view = new EditorView({ parent, state: makeState(text, language) })

  return {
    view,

    /** The text as it would be saved. */
    text: () => view.state.doc.toString(),

    /** Replace the whole text (the file changed on disk). Not reported as an edit, and not an undo step. */
    setText(next) {
      const head = Math.min(view.state.selection.main.head, next.length)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        selection: { anchor: head },
        annotations: [external.of(true)]
      })
    },

    setLanguage(next) {
      view.dispatch({ effects: languageSlot.reconfigure(next || []) })
    },

    /**
     * Show another document in this editor, with a fresh undo history.
     * To come back to the one showing now, take a `snapshot()` first.
     */
    open(nextText, nextLanguage = null) {
      view.setState(makeState(nextText, nextLanguage))
    },

    /** The document as it is now: text, selection, undo history and scroll position. */
    snapshot: () => ({ state: view.state, scroll: view.scrollSnapshot() }),

    /** Show a document again as a `snapshot()` left it. */
    restore({ state, scroll }) {
      view.setState(state)
      view.dispatch({ effects: scroll })
    },

    /** Where the caret is: { line, column }. */
    caret: () => toPosition(view.state.doc, view.state.selection.main.head),

    /**
     * Put the caret at a position, bring it into view and take the focus.
     *
     * @param {{line: number, column?: number}} position
     * @param {{flash?: boolean}} [options] Tint the line for a moment.
     */
    goTo(position, { flash = false } = {}) {
      const offset = toOffset(view.state.doc, position)
      const effects = [EditorView.scrollIntoView(offset, { y: 'center' })]
      if (flash) effects.push(setFlash.of(view.state.doc.lineAt(offset).from))
      view.dispatch({ selection: { anchor: offset }, effects })
      view.focus()
      if (flash) {
        clearTimeout(flashTimer)
        flashTimer = setTimeout(() => view.dispatch({ effects: setFlash.of(null) }), FLASH_MS)
      }
    },

    // What the Edit menu's items do here.
    undo: () => undo(view),
    redo: () => redo(view),
    selectAll: () => selectAll(view),

    focus: () => view.focus(),

    destroy() {
      clearTimeout(flashTimer)
      view.destroy()
    }
  }
}
