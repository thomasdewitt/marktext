// Find and replace in the editor, driven from outside: the app's find bar
// (components/search) asks, and shows the count these functions return.
//
// The work is CodeMirror's search extension. It marks matches only while its
// own panel is open, so a panel with nothing in it is opened for as long as
// there is something to find. The theme gives it no height; it must not be
// `display: none`, which CodeMirror measures as a panel that covers the whole
// view, and then every scroll to a match or the caret stops just out of sight.

import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  setSearchQuery
} from '@codemirror/search'
import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

// More matches than this are not counted: the bar shows the count, and
// nobody steps through ten thousand.
const MOST_COUNTED = 10000

const emptyPanel = () => ({ dom: document.createElement('div') })

// A match comes to the middle of the view: the find bar lies over the top of
// the text, where a match just scrolled into view would be hidden under it.
const toMiddle = (range) => EditorView.scrollIntoView(range, { y: 'center' })

/** The extension an editor needs for the functions below. */
export const findExtension = () => search({ createPanel: emptyPanel, scrollToMatch: toMiddle })

const queryOf = (value, { isCaseSensitive, isWholeWord, isRegexp } = {}, replacement = '') =>
  new SearchQuery({
    search: value,
    caseSensitive: !!isCaseSensitive,
    wholeWord: !!isWholeWord,
    regexp: !!isRegexp,
    replace: replacement
  })

/**
 * What the find bar shows: every match of the current search, and which of
 * them is selected (-1 for none).
 *
 * @returns {{value: string, matches: Array<{from: number, to: number}>, index: number}}
 */
export const findState = (view) => {
  const query = getSearchQuery(view.state)
  const matches = []
  if (query.valid) {
    const cursor = query.getCursor(view.state)
    for (let step = cursor.next(); !step.done && matches.length < MOST_COUNTED; step = cursor.next()) {
      matches.push({ from: step.value.from, to: step.value.to })
    }
  }
  const { from, to } = view.state.selection.main
  return { value: query.search, matches, index: matches.findIndex((match) => match.from === from && match.to === to) }
}

/**
 * Mark the matches of `value`, moving neither the caret nor the view. An empty
 * `value` ends the search and removes the marks.
 */
export const markMatches = (view, value, options) => {
  view.dispatch({ effects: setSearchQuery.of(queryOf(value, options)) })
  if (value) openSearchPanel(view)
  else closeSearchPanel(view)
  return findState(view)
}

/**
 * Search for `value` and select its first match at or after the caret. An
 * empty `value` ends the search and removes the marks.
 *
 * @param {{isCaseSensitive?: boolean, isWholeWord?: boolean, isRegexp?: boolean}} options
 */
export const find = (view, value, options) => {
  const state = markMatches(view, value, options)
  if (state.index === -1 && state.matches.length) {
    const caret = view.state.selection.main.from
    const next = state.matches.find((match) => match.from >= caret) || state.matches[0]
    view.dispatch({
      selection: { anchor: next.from, head: next.to },
      effects: toMiddle(EditorSelection.range(next.from, next.to))
    })
    state.index = state.matches.indexOf(next)
  }
  return state
}

/** Select the next or the previous match of the current search. */
export const findStep = (view, direction) => {
  if (direction === 'prev') findPrevious(view)
  else findNext(view)
  return findState(view)
}

/**
 * Replace the selected match (or, with `isSingle` false, every match) of the
 * current search with `replacement`.
 */
export const replace = (view, replacement, { isSingle = true, ...options } = {}) => {
  const current = getSearchQuery(view.state)
  view.dispatch({ effects: setSearchQuery.of(queryOf(current.search, options, replacement)) })
  if (isSingle) replaceNext(view)
  else replaceAll(view)
  return findState(view)
}
