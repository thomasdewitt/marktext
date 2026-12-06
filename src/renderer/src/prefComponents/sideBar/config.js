import GeneralIcon from '@/assets/icons/pref_general.svg'
import EditorIcon from '@/assets/icons/pref_editor.svg'
import MarkdownIcon from '@/assets/icons/pref_markdown.svg'
import ThemeIcon from '@/assets/icons/pref_theme.svg'
import KeyBindingIcon from '@/assets/icons/pref_key_binding.svg'

import preferences from '../../../../main/preferences/schema.json'
import { t } from '../../i18n'

export const getCategory = () => [
  {
    name: t('preferences.categories.general'),
    label: 'general',
    icon: GeneralIcon,
    path: '/preference/general'
  },
  {
    name: t('preferences.categories.editor'),
    label: 'editor',
    icon: EditorIcon,
    path: '/preference/editor'
  },
  {
    name: t('preferences.categories.markdown'),
    label: 'markdown',
    icon: MarkdownIcon,
    path: '/preference/markdown'
  },
  {
    name: t('preferences.categories.theme'),
    label: 'theme',
    icon: ThemeIcon,
    path: '/preference/theme'
  },
  {
    name: t('preferences.categories.keybindings'),
    label: 'keybindings',
    icon: KeyBindingIcon,
    path: '/preference/keybindings'
  }
]

// Settings shown on no preference page, so not offered by the search.
const UNLISTED = new Set([
  'customCss',
  'sideBarVisibility',
  'tabBarVisibility',
  'sourceCodeModeEnabled',
  'searchExclusions',
  'searchMaxFileSize',
  'searchIncludeHidden',
  'searchNoIgnore',
  'searchFollowSymlinks',
  'watcherUsePolling'
])
const PAGES = ['general', 'editor', 'markdown', 'theme', 'keybindings']

// The settings the preference search looks through, in the current language and in English.
// A schema description reads "Category--What it does" (a few use one dash).
export const getTranslatedSearchContent = () =>
  Object.keys(preferences)
    .filter((key) => !UNLISTED.has(key))
    .map((key) => {
      const { description, enum: emums } = preferences[key]
      const [, category, what] = /^(.*?)-+(.*)$/.exec(description) || ['', description, description]
      const categoryKey = category.toLowerCase()
      return {
        key,
        category: t(`preferences.search.categories.${categoryKey}`),
        categoryEn: category,
        preference: t(`preferences.search.items.${key}`),
        preferenceEn: what,
        routeCategory: PAGES.includes(categoryKey) ? categoryKey : 'general',
        description,
        enum: emums
      }
    })
