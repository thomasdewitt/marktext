import { delay } from '@/util'
import bus from '../bus'
import getCommandDescriptionById from './descriptions'
import { t } from '../i18n'
import { dispatchIpcLocally } from '../util/ipcSubscriptions'

const crlfDescription = 'Carriage return and line feed (CRLF)'
const lfDescription = 'Line feed (LF)'

class LineEndingCommand {
  constructor(editorState) {
    this.id = 'file.line-ending'
    this.description = getCommandDescriptionById('file.line-ending')
    this.placeholder = t('commandPalette.placeholders.selectOption')

    this.subcommands = [
      {
        id: 'file.line-ending-crlf',
        description: crlfDescription,
        value: 'crlf'
      },
      {
        id: 'file.line-ending-lf',
        description: lfDescription,
        value: 'lf'
      }
    ]
    this.subcommandSelectedIndex = -1

    // Reference to editor state.
    this._editorState = editorState
  }

  run = async () => {
    const { id, lineEnding } = this._editorState.currentFile
    // Nothing to choose for: the palette stays closed.
    if (!id) throw new Error(null)
    if (lineEnding === 'crlf') {
      this.subcommandSelectedIndex = 0
      this.subcommands[0].description = `${crlfDescription} - current`
      this.subcommands[1].description = lfDescription
    } else {
      this.subcommandSelectedIndex = 1
      this.subcommands[0].description = crlfDescription
      this.subcommands[1].description = `${lfDescription} - current`
    }
  }

  execute = async () => {
    // Timeout to hide the command palette and then show again to prevent issues.
    await delay(100)
    bus.emit('show-command-palette', this)
  }

  executeSubcommand = async (_, value) => {
    dispatchIpcLocally('mt::set-line-ending', value)
  }

  unload = () => {}
}

export default LineEndingCommand
