<template>
  <div class="doc-toolbar title-no-drag" :class="{ inline, revealed }">
    <!-- LaTeX: a build in progress, or how many errors the last one had. -->
    <span v-if="building" class="build-spinner" data-testid="latex-building" :title="t('docToolbar.building')"></span>
    <button
      v-else-if="problem"
      class="build-errors"
      data-testid="latex-errors"
      :title="problem.title"
      @click.stop="goToFirstError"
    >
      {{ problem.label }}
    </button>

    <button
      v-if="hasPreview"
      class="tool"
      :class="{ on: previewShown }"
      data-testid="toggle-preview"
      :title="previewShown ? t('docToolbar.hidePreview') : t('docToolbar.showPreview')"
      @click.stop="dispatchIpcLocally('mt::preview-toggle')"
    >
      <!-- a window split in two, the right half filled -->
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" />
        <path d="M9 3h4.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9z" fill="currentColor" />
      </svg>
    </button>

    <button
      v-if="hasPreview"
      class="tool"
      :class="{ on: previewShownApart }"
      data-testid="preview-detach"
      :title="previewShownApart ? t('preview.dock') : t('preview.detach')"
      @click.stop="togglePreviewWindow"
    >
      <!-- an arrow leaving a box -->
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M9.5 2.5h4v4M13.5 2.5 7.5 8.5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>

    <button
      v-if="currentFile.id"
      class="tool"
      :class="{ on: comparing }"
      data-testid="toggle-compare"
      :title="comparing ? t('diff.close') : t('diff.open')"
      @click.stop="dispatchIpcLocally('mt::compare-toggle')"
    >
      <!-- plus over minus -->
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2.2v6.6M4.7 5.5h6.6M4.7 12.8h6.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>
    </button>

    <button
      class="tool"
      :class="{ on: sourceCode }"
      data-testid="toggle-source-code"
      :title="t('docToolbar.sourceCode')"
      @click.stop="toggleSourceCode"
    >
      <!-- </> -->
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M5 4.5 1.5 8 5 11.5M11 4.5 14.5 8 11 11.5M9.2 3 6.8 13"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
  </div>
</template>

<script setup>
// The few controls of the document in front, at the top right of the window:
// the preview (shown or hidden, beside the editor or in its own window),
// source code mode, and for LaTeX the state of the build. The buttons show
// only while the pointer is at the top of the window (`revealed`); the state
// of the build always shows.

import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { goToPlace } from '@/editor/jump'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { dispatchIpcLocally } from '@/util/ipcSubscriptions'
import { comparing } from '../diff/diffState'
import { previewOf } from '../preview/previewOf'
import { previewDetached, previewVisible, setPreviewDetached, setPreviewVisible } from '../preview/paneState'

defineProps({
  // Beside the word count, in its row, rather than placed on its own.
  inline: { type: Boolean, default: false },
  // The pointer is at the top of the window.
  revealed: { type: Boolean, default: false }
})

const { t } = useI18n()
const { currentFile } = storeToRefs(useEditorStore())
const { sourceCode } = storeToRefs(usePreferencesStore())

const hasPreview = computed(() => !!previewOf(currentFile.value))

const latex = computed(() => (currentFile.value && currentFile.value.latex) || null)
const building = computed(() => !!latex.value && latex.value.building)

// What is wrong with the last build, if anything: { label, title, error }.
const problem = computed(() => {
  const state = latex.value
  if (!state) return null
  if (state.failure) return { label: '!', title: state.failure.message, error: null }
  if (!state.errors.length) return null
  const [first] = state.errors
  const where = first.line ? `${t('docToolbar.line')} ${first.line}: ` : ''
  return { label: String(state.errors.length), title: `${where}${first.message}`, error: first }
})

const previewShown = computed(() => previewVisible.value && (previewDetached.value || !comparing.value))
const previewShownApart = computed(() => previewVisible.value && previewDetached.value)

// Into a window of its own (shown, if it was hidden), or back beside the editor.
const togglePreviewWindow = () => {
  if (previewShownApart.value) {
    setPreviewDetached(false)
  } else {
    setPreviewDetached(true)
    setPreviewVisible(true)
  }
}

const toggleSourceCode = () => dispatchIpcLocally('mt::toggle-view-mode-entry', 'sourceCode')

// To the first error, in whichever file of the document it is.
const goToFirstError = () => {
  const error = problem.value && problem.value.error
  if (!error || !error.line) return
  goToPlace({ pathname: error.file || currentFile.value.pathname, position: { line: error.line, column: 0 }, flash: 'line' })
}
</script>

<style scoped>
.doc-toolbar {
  position: absolute;
  top: 0;
  /* Left of the word count (macOS, native title bars) or the window buttons. */
  right: 146px;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 2px;
}
.doc-toolbar.inline {
  position: static;
  margin-right: 2px;
}
/* Out of sight until the pointer comes to the top of the window, or a key
   brings the focus to one of them. */
.tool {
  opacity: 0;
  transition: opacity 0.2s ease-in-out;
}
.revealed .tool,
.doc-toolbar:focus-within .tool {
  opacity: 1;
}
.tool,
.build-errors {
  border: none;
  background: none;
  padding: 0;
  cursor: pointer;
  border-radius: 4px;
  color: var(--editorColor30);
}
.tool {
  width: 24px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  & svg {
    width: 15px;
    height: 15px;
  }
}
.tool:hover {
  color: var(--editorColor);
  background: var(--editorColor10);
}
.tool.on {
  color: var(--themeColor);
}
.build-errors {
  min-width: 18px;
  height: 18px;
  margin-right: 4px;
  padding: 0 5px;
  font-size: 11px;
  line-height: 18px;
  color: #fff;
  background: #e5534b;
  border-radius: 9px;
}
.build-spinner {
  width: 11px;
  height: 11px;
  margin-right: 7px;
  box-sizing: border-box;
  border: 1.5px solid var(--editorColor30);
  border-top-color: transparent;
  border-radius: 50%;
  animation: doc-toolbar-spin 0.8s linear infinite;
}
@keyframes doc-toolbar-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
