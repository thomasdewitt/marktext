// Whether the preview of a document is shown, where (beside the editor or in
// a window of its own) and how wide, remembered across sessions in the
// window's localStorage (as the sidebar width is).

import { ref } from 'vue'

const VISIBLE_KEY = 'preview-visible'
const DETACHED_KEY = 'preview-detached'
const FRACTION_KEY = 'preview-fraction'

// Below these the editor or the preview stops being usable. A blog page's CSS
// is responsive and a PDF is scaled to the pane, so both cope with a
// phone-sized pane.
export const MIN_EDITOR_WIDTH = 320
export const MIN_PREVIEW_WIDTH = 260
const DEFAULT_FRACTION = 0.45

const clampFraction = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 && n < 1 ? n : DEFAULT_FRACTION
}

/**
 * The preview's width in a split of `total` pixels when it should take
 * `fraction` of them. Each side keeps its minimum while the split is wide
 * enough for both; in a narrower one, neither gets more than half.
 */
export const previewWidth = (total, fraction) => {
  const low = Math.min(MIN_PREVIEW_WIDTH, total / 2)
  const high = Math.max(total - MIN_EDITOR_WIDTH, total / 2)
  return Math.round(Math.min(Math.max(total * clampFraction(fraction), low), high))
}

/** Whether the preview is shown for a document that has one. */
export const previewVisible = ref(localStorage.getItem(VISIBLE_KEY) !== 'false')

/** Whether the preview, when shown, is in its own window rather than beside the editor. */
export const previewDetached = ref(localStorage.getItem(DETACHED_KEY) === 'true')

/** The share of the editor area the docked preview takes. */
export const previewFraction = ref(clampFraction(localStorage.getItem(FRACTION_KEY)))

export const setPreviewVisible = (visible) => {
  previewVisible.value = !!visible
  localStorage.setItem(VISIBLE_KEY, String(previewVisible.value))
}

export const setPreviewDetached = (detached) => {
  previewDetached.value = !!detached
  localStorage.setItem(DETACHED_KEY, String(previewDetached.value))
}

export const setPreviewFraction = (fraction) => {
  previewFraction.value = clampFraction(fraction)
  localStorage.setItem(FRACTION_KEY, String(previewFraction.value))
}
