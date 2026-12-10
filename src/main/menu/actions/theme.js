import { ipcMain } from 'electron'

export const selectAppearance = (appearance) => {
  ipcMain.emit('set-user-preference', { appearance })
}
