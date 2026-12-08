// The path of a file copied in Finder or Explorer, or '' (src/main/clipboard.js).
export const guessClipboardFilePath = () => window.electron.ipcRenderer.sendSync('mt::clipboard-file-path') || ''
