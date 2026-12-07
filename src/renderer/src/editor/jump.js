// Going to a place in a file from outside the editor: a click in the PDF, an
// error in the build log. The file may be the tab in front, a tab behind it,
// or not open at all, so the jump is kept here until the editor shows the
// file and takes it (textEditor.vue).

import bus from '@/bus'
import { useEditorStore } from '@/store/editor'

// The one jump waiting: { pathname, position, end, flash }. A newer one replaces it.
let waiting = null

const samePath = (a, b) => !!a && !!b && window.fileUtils.isSamePathSync(a, b)

/**
 * Put the caret at a place in a file, opening the file or bringing its tab to
 * the front as needed.
 *
 * @param {object} place
 * @param {string} place.pathname
 * @param {{line: number, column?: number}} place.position
 * @param {{line: number, column?: number}} [place.end] Select from `position` to here (a search hit).
 * @param {false | 'line' | 'word'} [place.flash] What to tint for a moment (see the editor's `goTo`).
 */
export const goToPlace = ({ pathname, position, end = null, flash = false }) => {
  const store = useEditorStore()
  waiting = { pathname, position, end, flash }
  const tab = store.tabs.find((candidate) => samePath(candidate.pathname, pathname))
  if (!tab) {
    window.electron.ipcRenderer.send('mt::open-file', pathname, {})
  } else if (!store.currentFile || tab.id !== store.currentFile.id) {
    store.UPDATE_CURRENT_FILE(tab)
  } else {
    bus.emit('text-editor:take-jump')
  }
}

/** The jump waiting for the file at `pathname`, which is then no longer waiting. */
export const takeJump = (pathname) => {
  if (!waiting || !samePath(waiting.pathname, pathname)) return null
  const jump = waiting
  waiting = null
  return jump
}
