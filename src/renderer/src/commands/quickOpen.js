import { delay } from '@/util'
import { rank } from '@/util/fuzzy'
import bus from '../bus'
import getCommandDescriptionById from './descriptions'
import { t } from '../i18n'

const MOST_SHOWN = 50

const nameStartOf = (path) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1

// Quick Open: the files of the open folder, as the sidebar has them, and the
// open tabs. Before anything is typed it lists the open tabs.
class QuickOpenCommand {
  constructor({ editor, project }) {
    this.id = 'file.quick-open'
    this.description = getCommandDescriptionById('file.quick-open')
    this.placeholder = null
    this.shortcut = null

    this.subcommands = []
    this.subcommandSelectedIndex = -1

    this._editorState = editor
    this._projectState = project
    this._files = []
  }

  run = async () => {
    this.placeholder = t('commandPalette.placeholders.searchFileToOpen')
    const { tabs, currentFile } = this._editorState
    const { projectTree } = this._projectState
    // Nothing to choose from.
    if (!projectTree && !tabs.length) throw new Error(null)

    const open = tabs.filter((tab) => tab.pathname)
    // The tab in front goes last: it is the one place there is no need to go.
    const others = open.filter((tab) => tab.id !== currentFile.id)
    const front = open.filter((tab) => tab.id === currentFile.id)
    this.subcommands = [...others, ...front].map((tab) => this._entry(tab.pathname))
    this.subcommandSelectedIndex = this.subcommands.length ? 0 : -1

    const paths = new Set(open.map((tab) => tab.pathname))
    const collect = (folder) => {
      for (const file of folder.files) if (file.isDocument) paths.add(file.pathname)
      folder.folders.forEach(collect)
    }
    if (projectTree) collect(projectTree)
    this._files = [...paths].map((pathname) => this._entry(pathname))
  }

  search = (query) =>
    query ? rank(query, this._files, (file) => file.description, nameStartOf).slice(0, MOST_SHOWN) : this.subcommands

  execute = async () => {
    // Timeout to hide the command palette and then show again to prevent issues.
    await delay(100)
    bus.emit('show-command-palette', this)
  }

  executeSubcommand = async (id) => {
    const { windowId } = global.marktext.env
    window.electron.ipcRenderer.send('mt::open-file-by-window-id', windowId, id)
  }

  unload = () => {
    this.subcommands = []
    this._files = []
  }

  // A file, by its path in the open folder, or its whole path outside it.
  _entry = (pathname) => {
    const { projectTree } = this._projectState
    const isInside = projectTree && window.fileUtils.isChildOfDirectory(projectTree.pathname, pathname)
    return {
      id: pathname,
      title: pathname,
      description: isInside ? window.path.relative(projectTree.pathname, pathname) : pathname
    }
  }
}

export default QuickOpenCommand
