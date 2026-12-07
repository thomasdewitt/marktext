// Cmd/Ctrl+/ comments out the lines the selection touches, or brings them
// back: in LaTeX a % at the start of each line, in Markdown (which has no line
// comment) one <!-- … --> around them. A language layer passes its tokens.

import { toggleBlockCommentByLine, toggleLineComment } from '@codemirror/commands'
import { EditorState, Prec } from '@codemirror/state'
import { keymap } from '@codemirror/view'

/** Comment out or bring back the lines the selection touches. */
export const toggleLinesComment = (target) => toggleLineComment(target) || toggleBlockCommentByLine(target)

/** @param {{ line?: string, block?: { open: string, close: string } }} tokens */
export const comments = (tokens) => [
  EditorState.languageData.of(() => [{ commentTokens: tokens }]),
  Prec.high(keymap.of([{ key: 'Mod-/', run: toggleLinesComment }]))
]
