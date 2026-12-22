// The fonts, sizes and column width the preferences ask of an editor, as the
// CSS variables editor/theme.js reads: for the element that holds one.

import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { usePreferencesStore } from '@/store/preferences'

export const useEditorLook = () => {
  const { editorFontFamily, codeFontFamily, fontSize, codeFontSize, lineHeight, editorLineWidth } = storeToRefs(usePreferencesStore())
  return computed(() => ({
    '--mtProseFont': editorFontFamily.value ? `'${editorFontFamily.value}', sans-serif` : undefined,
    '--mtCodeFont': codeFontFamily.value ? `'${codeFontFamily.value}', Menlo, Consolas, monospace` : undefined,
    '--mtFontSize': `${fontSize.value}px`,
    '--mtCodeFontSize': `${codeFontSize.value}px`,
    // The text column as wide as the preference asks ("80ch", "700px", "90%"), plus the
    // padding beside it; the theme's own width when the preference is empty.
    '--mtColumnWidth': /^[0-9]+(?:ch|px|%)$/.test(editorLineWidth.value) ? `calc(48px + ${editorLineWidth.value})` : undefined,
    '--mtLineHeight': lineHeight.value
  }))
}
