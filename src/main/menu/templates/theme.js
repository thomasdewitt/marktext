import * as actions from '../actions/theme'
import { t } from '../../i18n'

// Follow the system's light or dark setting (Sienna Light or Sienna Dark), or
// keep to one of them.
export const APPEARANCES = [
  { value: 'system', label: 'menu.theme.system' },
  { value: 'light', label: 'menu.theme.siennaLight' },
  { value: 'dark', label: 'menu.theme.siennaDark' }
]

export default function (userPreference) {
  const { appearance } = userPreference.getAll()
  return {
    label: t('menu.theme.theme'),
    id: 'themeMenu',
    submenu: APPEARANCES.map(({ value, label }) => ({
      label: t(label),
      type: 'radio',
      id: `appearance-${value}`,
      checked: appearance === value,
      click () {
        actions.selectAppearance(value)
      }
    }))
  }
}
