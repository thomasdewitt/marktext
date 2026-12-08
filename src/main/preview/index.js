// The preview's own window: the page or PDF of the document in front in an
// editor window, moved out of that window (to another monitor, say).
//
// The window belongs to its editor window. It shows whatever preview the
// editor sends it, reports clicks back, and is closed with the editor. It is
// not one of the app's windows in the window manager's sense: it has no tabs
// and no menu of its own, and closing it never quits anything.
//
// The two renderers do not talk to each other directly; everything goes
// through here:
//
//   editor → preview   mt::preview-window-show (preview | null)   → mt::preview-show
//                      mt::preview-window-send ({ type, ... })    → mt::preview-message
//                        types: 'reveal' { target }, 'reload'
//                      mt::preview-window-close
//   preview → editor   mt::preview-window-event ({ type, ... })   → mt::preview-event
//                        types: 'sync' { payload }, 'dock'
//                      and from here { type: 'closed' } when the user closes the window
//   preview → main     mt::preview-window-current (invoke): the preview to show, asked once on load

import path from 'path'
import { BrowserWindow, ipcMain } from 'electron'
import { enable as remoteEnable } from '@electron/remote/main'
import log from 'electron-log'
import windowStateKeeper from 'electron-window-state'
import BaseWindow from '../windows/base'
import { ensureWindowPosition } from '../windows/utils'
import { editorWinOptions, isLinux, isOsx } from '../config'

class PreviewWindow extends BaseWindow {
  constructor(accessor) {
    super(accessor)
    this.type = 'preview'
  }
}

// By the editor's webContents id: { win, preview, loaded, waiting }. Messages
// sent before the window's page has loaded wait in `waiting`.
const links = new Map()

const linkOfPreview = (contents) => {
  for (const [editorId, link] of links) {
    if (!link.win.isDestroyed() && link.win.webContents === contents) return { editorId, link }
  }
  return null
}

const titleOf = (preview) => (preview && preview.title ? `${preview.title} — Preview` : 'Preview')

const openWindow = (accessor, editor, preview) => {
  const state = windowStateKeeper({ defaultWidth: 820, defaultHeight: 1000, file: 'preview-window-state.json' })
  const { preferences, env } = accessor
  const base = new PreviewWindow(accessor)
  const options = {
    ...ensureWindowPosition(state),
    minWidth: 260,
    minHeight: 200,
    title: titleOf(preview),
    backgroundColor: base._getPreferredBackgroundColor(preferences.getItem('theme')),
    // Framed as the editor window is: the system's frame only when the user
    // chose native title bars, otherwise none and the page draws a title
    // strip (macOS keeps its window buttons, inset).
    frame: !isOsx && preferences.getItem('titleBarStyle') === 'native',
    titleBarStyle: isOsx ? 'hiddenInset' : 'default',
    // The same renderer as the editor's (Node, the webview tag for a blog page).
    webPreferences: editorWinOptions.webPreferences
  }
  if (isLinux) options.icon = path.join(process.cwd(), 'static', 'logo-96px.png')
  const win = new BrowserWindow(options)
  state.manage(win)
  win.removeMenu()
  remoteEnable(win.webContents)

  const link = { win, preview, loaded: false, waiting: [] }
  links.set(editor.id, link)

  // Electron 44 defines <webview> on a readystatechange event that the first
  // page of a new window can miss, and the blog page then never loads there.
  // A reload always defines it, so the page is reloaded once when it was
  // missed; messages wait for the reloaded page (mt::preview-window-current).
  win.webContents.once('did-finish-load', async () => {
    const defined = await win.webContents
      .executeJavaScript("typeof customElements.get('webview') === 'function'")
      .catch(() => true)
    if (defined || win.isDestroyed()) return
    log.warn('Preview window: <webview> was not defined on the first load; reloading')
    link.loaded = false
    win.webContents.reload()
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    log.error(`Preview window: did-fail-load ${code} ${description} @ ${url}`)
  })
  // The page sets its own title; the document's name is kept instead.
  win.on('page-title-updated', (event) => event.preventDefault())
  win.on('closed', () => {
    if (links.get(editor.id) !== link) return
    links.delete(editor.id)
    // Closed by the user (the editor closing it removes the link first).
    if (!editor.isDestroyed()) editor.send('mt::preview-event', { type: 'closed' })
  })
  editor.once('destroyed', () => closeWindow(editor.id))

  win.loadURL(base._buildUrlString(win.id, env, preferences))
  return link
}

const closeWindow = (editorId) => {
  const link = links.get(editorId)
  if (!link) return
  links.delete(editorId)
  if (!link.win.isDestroyed()) link.win.destroy()
}

/**
 * The editor window a preview window belongs to, or null when `win` is not a
 * preview window. For the menu: on macOS the menu bar stays the editor's while
 * the preview window is in front.
 */
export const editorOfPreviewWindow = (win) => {
  const found = win && !win.isDestroyed() ? linkOfPreview(win.webContents) : null
  if (!found) return null
  return BrowserWindow.getAllWindows().find((other) => other.webContents.id === found.editorId) || null
}

/** Call once, when the app is ready. */
export const setupPreviewWindows = (accessor) => {
  ipcMain.on('mt::preview-window-show', (event, preview) => {
    const editor = event.sender
    let link = links.get(editor.id)
    if (!link) {
      // Opened by the first document that has something to show.
      if (preview) openWindow(accessor, editor, preview)
      return
    }
    link.preview = preview
    link.win.setTitle(titleOf(preview))
    // A page still loading asks for the preview itself (mt::preview-window-current).
    if (link.loaded) link.win.webContents.send('mt::preview-show', preview)
  })

  ipcMain.on('mt::preview-window-send', (event, message) => {
    const link = links.get(event.sender.id)
    if (!link) return
    if (link.loaded) link.win.webContents.send('mt::preview-message', message)
    else link.waiting.push(message)
  })

  ipcMain.on('mt::preview-window-close', (event) => closeWindow(event.sender.id))

  ipcMain.handle('mt::preview-window-current', (event) => {
    const found = linkOfPreview(event.sender)
    if (!found) return null
    const { link } = found
    link.loaded = true
    // After the answer, so the page has its preview when these arrive.
    const waiting = link.waiting.splice(0)
    setImmediate(() => {
      if (link.win.isDestroyed()) return
      for (const message of waiting) link.win.webContents.send('mt::preview-message', message)
    })
    return link.preview
  })

  ipcMain.on('mt::preview-window-event', (event, message) => {
    const found = linkOfPreview(event.sender)
    if (!found) return
    const editor = BrowserWindow.getAllWindows().find((win) => win.webContents.id === found.editorId)
    if (!editor) return
    editor.webContents.send('mt::preview-event', message)
    // A click that goes to the source brings the editor forward to type in.
    if (message && message.type === 'sync') editor.focus()
  })
}
