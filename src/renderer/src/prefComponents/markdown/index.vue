<template>
  <div class="pref-markdown">
    <h4>{{ t('preferences.markdown.title') }}</h4>

    <compound>
      <template #head>
        <h6 class="title">{{ t('preferences.markdown.extensions.title') }}</h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.markdown.extensions.superSubScript')"
          :bool="superSubScript"
          :on-change="(value) => onSelectChange('superSubScript', value)"
          more="https://pandoc.org/MANUAL.html#superscripts-and-subscripts"
        ></bool>
        <bool
          :description="t('preferences.markdown.extensions.footnote')"
          :notes="t('preferences.markdown.extensions.footnoteNotes')"
          :bool="footnote"
          :on-change="(value) => onSelectChange('footnote', value)"
          more="https://pandoc.org/MANUAL.html#footnotes"
        ></bool>
      </template>
    </compound>

    <compound>
      <template #head>
        <h6 class="title">{{ t('preferences.markdown.compatibility.title') }}</h6>
      </template>
      <template #children>
        <bool
          :description="t('preferences.markdown.compatibility.enableGitlab')"
          :bool="isGitlabCompatibilityEnabled"
          :on-change="(value) => onSelectChange('isGitlabCompatibilityEnabled', value)"
        ></bool>
      </template>
    </compound>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import Compound from '../common/compound'
import { usePreferencesStore } from '@/store/preferences'
import Bool from '../common/bool'
import { storeToRefs } from 'pinia'

const { t } = useI18n()

const preferenceStore = usePreferencesStore()

const {
  superSubScript,
  footnote,
  isGitlabCompatibilityEnabled
} = storeToRefs(preferenceStore)

const onSelectChange = (type, value) => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
}
</script>

<script>
export default {
  name: 'Markdown'
}
</script>

<style scoped>
.pref-markdown {
}
</style>
