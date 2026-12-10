import { t } from '../../i18n'

// The same choices as the Theme menu (src/main/menu/templates/theme.js).
export const getAppearanceOptions = () => [
  { label: t('menu.theme.system'), value: 'system' },
  { label: t('menu.theme.siennaLight'), value: 'light' },
  { label: t('menu.theme.siennaDark'), value: 'dark' }
]
