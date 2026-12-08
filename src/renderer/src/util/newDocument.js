// A new Markdown or LaTeX document wherever the writer chooses: the system's
// save dialog (main process, mt::new-document-dialog), starting in the folder
// of the file in front, or else the open folder. Used by the tab bar's "+"
// and the "New File" button shown when no tab is open. The sidebar's "+"
// makes one in the open folder by name instead. With a template id (see
// common/templates.js) the new file starts as that template: the File menu's
// "New from Template" and a right-click on the tab bar's "+".

import { useEditorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'

export const askForNewDocument = (templateId) => {
  const current = useEditorStore().currentFile?.pathname
  const start = current ? window.path.dirname(current) : useProjectStore().projectTree?.pathname || ''
  window.electron.ipcRenderer.send('mt::new-document-dialog', start, templateId)
}
