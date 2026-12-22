import { t, i18n } from '../i18n'

// Commands whose description is not at `commands.<group>.<name in camel case>`.
const KEYS = {
  'file.line-ending': 'commands.file.changeLineEnding',
  'file.close': 'commands.file.closeTab',
  'view.compare': 'menu.view.compare',
  'view.toggle-preview': 'menu.view.togglePreview',
  'view.reveal-in-preview': 'menu.view.revealInPreview'
}

const camelCase = (words) =>
  words
    .join('-')
    .replace(/[-.](\w)/g, (_, letter) => letter.toUpperCase())

// The description of the command `id`, in the current language ("file.save-as" is at
// `commands.file.saveAs`); the id itself when there is none.
export const descriptionKey = (id) => {
  const [group, ...name] = id.split('.')
  return KEYS[id] || `commands.${group}.${camelCase(name)}`
}

export default (id) => {
  const key = descriptionKey(id)
  return i18n.global.te(key, 'en') ? t(key) : id
}
