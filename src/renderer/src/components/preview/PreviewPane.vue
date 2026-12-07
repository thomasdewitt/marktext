<template>
  <div class="preview-pane" :class="{ detached }">
    <!-- Each kind of view is mounted with its first document and then kept,
         hidden while another kind (or no preview) is in front, so a page or
         PDF and its scroll position survive a visit to another tab. -->
    <blog-preview
      v-if="last.page"
      v-show="kind === 'page'"
      ref="pageRef"
      :html-path="last.page.path"
      :revision="last.page.revision"
      :held="last.page.held"
      @go-to-source="(click) => emit('sync', { kind: 'page', click })"
    ></blog-preview>

    <pdf-preview
      v-if="last.pdf"
      v-show="kind === 'pdf' && !message"
      ref="pdfRef"
      :pdf-path="last.pdf.path"
      :revision="last.pdf.revision"
      @sync-click="({ position, context }) => emit('sync', { kind: 'pdf', position, context })"
    ></pdf-preview>

    <div v-if="message" class="preview-message">{{ message }}</div>

    <div class="preview-tools">
      <button
        v-if="detached"
        data-testid="preview-dock"
        :title="t('preview.dock')"
        :aria-label="t('preview.dock')"
        @click="emit('dock')"
      >
        <!-- a window split in two, the right half filled -->
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" />
          <path d="M9 3h4.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9z" fill="currentColor" />
        </svg>
      </button>
      <template v-else>
        <button
          data-testid="preview-detach"
          :title="t('preview.detach')"
          :aria-label="t('preview.detach')"
          @click="emit('detach')"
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
          data-testid="preview-close"
          :title="t('preview.close')"
          :aria-label="t('preview.close')"
          @click="emit('close')"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
          </svg>
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
// The preview of one document (see previewOf.js): a blog post's page or a
// LaTeX document's PDF, with the two buttons every preview has. It is given
// the preview as a prop and reports what happens in it, and knows nothing of
// the editor, so the same pane is used beside the editor
// (editorWithTabs/index.vue) and alone in the preview's own window
// (pages/preview.vue).

import { computed, defineAsyncComponent, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BlogPreview from '../blogPreview/BlogPreview.vue'

// The PDF view brings pdf.js, a megabyte of script that only a LaTeX
// document needs. It is loaded when a PDF preview first comes to the front
// (while the first build is still running), so a session of Markdown alone
// never loads it.
const loadPdfView = () => import('../pdfPreview/PdfPreview.vue')
const PdfPreview = defineAsyncComponent(loadPdfView)

const props = defineProps({
  // What to show, or null when the document in front has no preview.
  preview: { type: Object, default: null },
  // Whether this pane is the preview's own window.
  detached: { type: Boolean, default: false }
})

const emit = defineEmits([
  // A click that asks for its place in the source:
  //   { kind: 'page', click }              click: { context }, the words around the place (preview/blogSync.js)
  //   { kind: 'pdf', position, context }   a place on a PDF page and the words around it
  //                                        (see docs/dev/NEW_EDITOR.md)
  'sync',
  // The buttons: hide the preview, move it to its own window, move it back.
  'close',
  'detach',
  'dock'
])

const { t } = useI18n()

const kind = computed(() => (props.preview ? props.preview.kind : null))
watch(
  kind,
  (current) => {
    if (current === 'pdf') loadPdfView()
  },
  { immediate: true }
)

// The last preview of each kind, which its view keeps showing while hidden.
const last = reactive({ page: null, pdf: null })
watch(
  () => props.preview,
  (preview) => {
    if (preview && preview.kind in last && preview.path) last[preview.kind] = preview
  },
  { immediate: true, deep: true }
)

// Shown instead of a view when there is nothing to draw.
const message = computed(() => {
  const preview = props.preview
  if (!preview) return t('preview.none')
  if (preview.path) return null
  return preview.building ? t('preview.building') : t('preview.noPdf')
})

const pageRef = ref(null)
const pdfRef = ref(null)
const viewOf = () => ({ page: pageRef.value, pdf: pdfRef.value })[kind.value] || null

// A reveal asked of the PDF view while its script was still loading.
let pendingPdfReveal = null
watch(pdfRef, (view) => {
  if (view && pendingPdfReveal) {
    view.reveal(pendingPdfReveal, { flash: true })
    pendingPdfReveal = null
  }
})

/**
 * Scroll the view to a place in the document and mark it. What `target` is
 * depends on the kind of view: for a page `{ context }` (preview/blogSync.js),
 * for a PDF `{ boxes, context }` (preview/latexSync.js).
 */
const reveal = (target) => {
  const view = viewOf()
  if (view) view.reveal(target, { flash: true })
  else if (kind.value === 'pdf' && last.pdf) pendingPdfReveal = target
}

/** Read the shown file, and what it loads, from disk again. */
const reload = () => {
  const view = viewOf()
  if (view && view.reload) view.reload()
}

defineExpose({ reveal, reload })
</script>

<style scoped>
.preview-pane {
  position: relative;
  height: 100%;
  min-width: 0;
  background: #fff; /* paper: a page's own background, and a PDF's */
}
.preview-message {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--editorColor50);
  background: var(--editorBgColor);
}
.preview-tools {
  position: absolute;
  top: 6px;
  right: 8px;
  display: flex;
  gap: 4px;
  opacity: 0.55;
  transition: opacity 0.15s;
}
.preview-pane:hover .preview-tools {
  opacity: 1;
}
.preview-tools button {
  width: 24px;
  height: 24px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  color: var(--editorColor80);
  background: var(--floatBgColor);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.15);
}
.preview-tools button:hover {
  color: var(--themeColor);
}
.preview-tools svg {
  width: 14px;
  height: 14px;
}
</style>
