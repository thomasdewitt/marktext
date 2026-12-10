<template>
  <div class="pref-theme">
    <h4>{{ t('preferences.theme.title') }}</h4>
    <cur-select
      :description="t('preferences.theme.appearance')"
      :value="appearance"
      :options="getAppearanceOptions()"
      :on-change="(value) => onSelectChange('appearance', value)"
    ></cur-select>
    <separator></separator>
    <div>
      <div style="font-size: smaller; color: var(--editorColor)">{{ t('preferences.theme.customCss') }}</div>
      <textarea
        style="
          width: 100%;
          background: transparent;
          color: var(--editorColor);
          border: 1px solid var(--editorColor10);
        "
        rows="10"
        :value="customCss"
        @change="(event) => onSelectChange('customCss', event.target.value)"
      ></textarea>
    </div>
  </div>
</template>

<script setup>
import { usePreferencesStore } from '@/store/preferences'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { getAppearanceOptions } from './config'
import CurSelect from '../common/select'
import Separator from '../common/separator'

const { t } = useI18n()
const preferenceStore = usePreferencesStore()

const { appearance, customCss } = storeToRefs(preferenceStore)

const onSelectChange = (type, value) => {
  preferenceStore.SET_SINGLE_PREFERENCE({ type, value })
}
</script>
