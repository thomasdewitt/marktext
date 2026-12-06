<template>
  <div class="preview-window" :class="{ 'own-strip': ownStrip }">
    <!-- Without the system's frame, the window is moved by this strip. -->
    <div v-if="ownStrip" class="title-strip" :class="{ mac: isOsx }">
      <span class="title">{{ title }}</span>
      <button
        v-if="!isOsx"
        class="close-window"
        data-testid="preview-window-close"
        :title="t('preview.closeWindow')"
        :aria-label="t('preview.closeWindow')"
        @click="closeWindow"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
        </svg>
      </button>
    </div>
    <preview-pane
      ref="paneRef"
      class="pane"
      :preview="preview"
      detached
      @sync="(payload) => report({ type: 'sync', payload })"
      @dock="report({ type: 'dock' })"
    ></preview-pane>
  </div>
</template>

<script setup>
// The page of the preview's own window (see src/main/preview): one pane,
// showing what the editor window sends and reporting clicks back to it.

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PreviewPane from '@/components/preview/PreviewPane.vue'
import { addThemeStyle } from '@/util/theme'
import { DEFAULT_STYLE } from '@/config'
import { isOsx } from '@/util'
import { createIpcRegistry } from '@/util/ipcSubscriptions'

const { t } = useI18n()
const initialState = global.marktext.initialState || DEFAULT_STYLE
// The same rule as in src/main/preview: the system's frame only with native title bars, and never on macOS.
const ownStrip = isOsx || initialState.titleBarStyle !== 'native'

const preview = ref(null)
const paneRef = ref(null)
const title = computed(() => (preview.value && preview.value.title) || '')
const ipc = createIpcRegistry()

const report = (message) => window.electron.ipcRenderer.send('mt::preview-window-event', message)
const closeWindow = () => window.close()

onMounted(async () => {
  addThemeStyle(initialState.theme)
  ipc.subscribe('mt::preview-show', (_event, shown) => {
    preview.value = shown
  })
  ipc.subscribe('mt::preview-message', (_event, message) => {
    if (message.type === 'reveal') paneRef.value.reveal(message.target)
    else if (message.type === 'reload') paneRef.value.reload()
  })
  // Anything sent before this page was listening.
  const current = await window.electron.ipcRenderer.invoke('mt::preview-window-current')
  if (!preview.value) preview.value = current
})

onBeforeUnmount(() => ipc.tearDown())
</script>

<style scoped>
.preview-window {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--editorBgColor);
}
.title-strip {
  flex: none;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  font-size: 12px;
  color: var(--editorColor50);
  user-select: none;
  -webkit-app-region: drag;
}
.title {
  max-width: 70%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.close-window {
  position: absolute;
  right: 6px;
  width: 22px;
  height: 20px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 4px;
  background: none;
  cursor: pointer;
  color: var(--editorColor50);
  -webkit-app-region: no-drag;
  & svg {
    width: 13px;
    height: 13px;
  }
}
.close-window:hover {
  color: var(--editorColor);
  background: var(--editorColor10);
}
.pane {
  flex: 1;
  min-height: 0;
}
</style>
