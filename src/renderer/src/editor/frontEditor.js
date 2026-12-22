// The editor in use and the tab it shows, for the parts of the window that
// work beside it: { editor, tabId, language }, a new object whenever another
// tab is shown or it is shown another way. `language` is the layer that
// formats the document, as an extension for an editor nobody types in.

import { shallowRef } from 'vue'

export const frontEditor = shallowRef(null)
