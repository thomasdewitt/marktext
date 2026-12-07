// What is selected in the editor in front, for the parts of the app that
// start from it: the find bar and Find in Folder open searching for it.

import bus from '../bus'

/** The selected word or phrase; '' with nothing selected, or with more than a line. */
export const selectedPhrase = () => {
  let selected = ''
  // The editor in front answers at once (components/editorWithTabs/textEditor.vue).
  bus.emit('editor:selected-text', (text) => {
    selected = text
  })
  return selected.includes('\n') ? '' : selected
}
