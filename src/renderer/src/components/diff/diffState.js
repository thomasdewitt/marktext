// Whether the document is being compared with a committed version. Not kept
// between sessions: a window starts with the text and its preview.

import { ref } from 'vue'

export const comparing = ref(false)

/** The width of the map of the document at the pane's right edge. */
export const MAP_WIDTH = 72

/** The pane's width: what is left for its text is as wide as the editor, so that lines break alike. */
export const comparePaneWidth = (total) => Math.round((total + MAP_WIDTH) / 2)
