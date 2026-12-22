<template>
  <div class="diff-pane" data-testid="diff-pane">
    <div class="diff-head">
      <select v-model="oldPick" class="diff-pick" data-testid="diff-old" :title="t('diff.oldVersion')" :disabled="!commits.length">
        <option v-for="(commit, index) of commits" :key="commit.hash" :value="commit.hash">
          {{ index ? nameOf(commit) : `${t('diff.latest')}: ${nameOf(commit)}` }}
        </option>
      </select>
      <span class="diff-arrow">→</span>
      <select v-model="newPick" class="diff-pick new" data-testid="diff-new" :title="t('diff.newVersion')" :disabled="!commits.length">
        <option value="">{{ t('diff.currentText') }}</option>
        <option v-for="commit of commits" :key="commit.hash" :value="commit.hash">{{ nameOf(commit) }}</option>
      </select>
      <span class="diff-counts" data-testid="diff-counts">
        <template v-if="counts && (counts.added || counts.removed)">
          <span class="added">+{{ counts.added }}</span> <span class="removed">−{{ counts.removed }}</span>
        </template>
        <template v-else-if="counts">{{ t('diff.same') }}</template>
      </span>
      <button :title="`${t('diff.previous')} (Shift+F7)`" data-testid="diff-previous" :disabled="!hasChanges" @click="comparison.goToChange(-1)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 10 8 5.5l4.5 4.5" /></svg>
      </button>
      <button :title="`${t('diff.next')} (F7)`" data-testid="diff-next" :disabled="!hasChanges" @click="comparison.goToChange(1)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" /></svg>
      </button>
      <button :title="t('diff.close')" data-testid="diff-close" @click="comparing = false">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <div class="diff-body">
      <div class="diff-side">
        <div v-show="!message" ref="oldRef" class="text-editor old-version" :class="{ plain: sourceCode || isPlain }" :style="look"></div>
        <div v-if="message" class="diff-message" data-testid="diff-message">{{ message }}</div>
      </div>
      <change-map v-show="!message" ref="mapRef" class="diff-map" :style="{ width: `${MAP_WIDTH}px` }" :source="mapSource"></change-map>
    </div>
    <!-- Two commits compared: the newer one lies over the editor. -->
    <teleport to="#over-the-editor">
      <div v-show="newPick && !message" ref="newRef" class="text-editor new-version" data-testid="diff-new-version" :class="{ plain: sourceCode || isPlain }" :style="look"></div>
    </teleport>
  </div>
</template>

<script setup>
// The document in front compared with a committed version of it: the old text
// here, level with the editor's, which stays the editor it is
// (editor/compare.js). By default the last commit's text against what is in
// the editor now, saved or not; or two commits against each other.

import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { createEditor } from '@/editor'
import { compare } from '@/editor/compare'
import { frontEditor } from '@/editor/frontEditor'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { kindOfTab } from 'common/filesystem/documentKind'
import { useEditorLook } from '../editorWithTabs/editorLook'
import ChangeMap from './ChangeMap.vue'
import { MAP_WIDTH, comparing } from './diffState'

const { t, locale } = useI18n()
const { currentFile } = storeToRefs(useEditorStore())
const { sourceCode } = storeToRefs(usePreferencesStore())
const look = useEditorLook()

const pathname = computed(() => currentFile.value.pathname || '')
const isPlain = computed(() => kindOfTab(currentFile.value) === 'text')

const commits = ref([])
const oldPick = ref('')
const newPick = ref('')
const message = ref(null)
const counts = ref(null)
const comparison = shallowRef(null)
const hasChanges = computed(() => !!counts.value && counts.value.added + counts.value.removed > 0)

const nameOf = ({ hash, date, subject }) => {
  const day = new Date(date).toLocaleDateString(locale.value, { year: 'numeric', month: 'short', day: 'numeric' })
  return `${day} · ${subject} (${hash.slice(0, 7)})`
}

// --- What there is to compare with ------------------------------------------------

const invoke = (channel, request) => window.electron.ipcRenderer.invoke(channel, request)
const REASONS = { 'no-git': 'diff.noGit', 'no-repository': 'diff.noRepository', 'not-committed': 'diff.notCommitted' }

let asked = 0
const readHistory = async () => {
  const request = ++asked
  const file = pathname.value
  const { commits: found, reason } = file
    ? await invoke('mt::git-history', { pathname: file })
    : { commits: [], reason: 'not-committed' }
  if (request !== asked) return
  const latest = commits.value[0]?.hash
  const kept = (hash) => found.some((commit) => commit.hash === hash)
  // Whoever compares with the latest commit goes on doing so when there is a new one.
  const wantsLatest = !oldPick.value || oldPick.value === latest || !kept(oldPick.value)
  commits.value = found
  if (wantsLatest) oldPick.value = found[0]?.hash || ''
  if (newPick.value && !kept(newPick.value)) newPick.value = ''
  message.value = reason ? t(REASONS[reason]) : null
}

// Another document: its own history, from its latest commit.
watch(
  pathname,
  () => {
    stop()
    commits.value = []
    oldPick.value = newPick.value = ''
    texts.clear()
    readHistory()
  }
)
// A commit made meanwhile, in a terminal say.
const onFocus = () => readHistory()

// --- The comparison ---------------------------------------------------------------

const oldRef = ref(null)
const newRef = ref(null)
const mapRef = ref(null)
let oldEditor = null
let newEditor = null

const stop = () => {
  if (comparison.value) comparison.value.destroy()
  comparison.value = null
  counts.value = null
}

const mapSource = () => comparison.value && {
  editor: comparedEditor,
  places: comparison.value.places(),
  scrollTo: comparison.value.scrollTo
}
let comparedEditor = null

const texts = new Map() // hash → text, of this document
const textIn = async (hash) => {
  if (!texts.has(hash)) {
    const { file } = commits.value.find((commit) => commit.hash === hash)
    texts.set(hash, await invoke('mt::git-text', { pathname: pathname.value, commit: { hash, file } }))
  }
  return texts.get(hash)
}

let started = 0
const start = async () => {
  const request = ++started
  const front = frontEditor.value
  if (!front || !oldPick.value || !oldRef.value) return stop()
  let oldText, newText
  try {
    ;[oldText, newText] = await Promise.all([textIn(oldPick.value), newPick.value && textIn(newPick.value)])
  } catch (error) {
    if (request === started) {
      stop()
      message.value = error.message
    }
    return
  }
  // Something else was asked for while the text was read.
  if (request !== started || front.tabId !== currentFile.value.id) return
  stop()
  if (!oldEditor) oldEditor = createEditor({ parent: oldRef.value, readOnly: true })
  oldEditor.open(oldText, front.language)
  comparedEditor = front.editor
  if (newPick.value) {
    if (!newEditor) newEditor = createEditor({ parent: newRef.value, readOnly: true })
    newEditor.open(newText, front.language)
    comparedEditor = newEditor
  }
  comparison.value = compare({
    old: oldEditor,
    current: comparedEditor,
    onChange: () => {
      if (!comparison.value) return
      counts.value = comparison.value.counts()
      if (mapRef.value) mapRef.value.redraw()
    },
    onScroll: () => mapRef.value && mapRef.value.frameView()
  })
}
watch([frontEditor, oldPick, newPick], start)

onMounted(() => {
  readHistory()
  window.addEventListener('focus', onFocus)
})
onBeforeUnmount(() => {
  started++
  asked++
  window.removeEventListener('focus', onFocus)
  stop()
  if (oldEditor) oldEditor.destroy()
  if (newEditor) newEditor.destroy()
})
</script>

<style scoped>
.diff-pane {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background: var(--editorBgColor);
}
/* Over the text and not above it: the two texts have to start at one height. */
.diff-pane {
  position: relative;
}
.diff-head {
  position: absolute;
  z-index: 2;
  top: 0;
  left: 0;
  right: 0;
  height: 32px;
  padding: 0 8px 0 14px;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--editorColor60);
  background: var(--editorBgColor);
  border-bottom: 1px solid var(--editorColor10);
}
.diff-pick {
  flex: 0 1 auto;
  min-width: 60px;
  max-width: 46%;
  height: 22px;
  padding: 0 4px;
  border: none;
  border-radius: 4px;
  outline: none;
  font: inherit;
  color: var(--editorColor);
  background: transparent;
  text-overflow: ellipsis;
  cursor: pointer;
}
.diff-pick.new {
  max-width: 30%;
}
.diff-pick option {
  color: var(--floatFontColor);
  background: var(--floatBgColor);
}
.diff-pick:hover,
.diff-pick:focus-visible,
.diff-head button:hover:not(:disabled) {
  background: var(--editorColor10);
}
.diff-arrow {
  color: var(--editorColor40);
}
.diff-counts {
  margin-left: auto;
  padding: 0 6px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.added {
  color: var(--diffNewText);
}
.removed {
  color: var(--diffOldText);
}
.diff-head button {
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  color: var(--editorColor60);
  background: none;
  cursor: pointer;
}
.diff-head button:disabled {
  opacity: 0.35;
  cursor: default;
}
.diff-head svg {
  display: block;
  width: 14px;
  height: 14px;
  margin: auto;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.diff-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.diff-side {
  position: relative;
  flex: 1;
  min-width: 0;
}
.diff-map {
  margin-top: 33px;
  height: calc(100% - 33px);
}
.diff-message {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 24px;
  text-align: center;
  font-size: 13px;
  color: var(--editorColor50);
}
.new-version {
  position: absolute;
  inset: 0;
  z-index: 1;
}
</style>
