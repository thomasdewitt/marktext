// The messages the editor store listens for, in one registry for all its parts
// (this folder and editor.js), so that TEAR_DOWN_IPC releases every one.

import { createIpcRegistry } from '../../util/ipcSubscriptions'

export const ipc = createIpcRegistry()
