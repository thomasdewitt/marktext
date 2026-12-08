import { getCurrentWindow, Menu as RemoteMenu, MenuItem as RemoteMenuItem } from '@electron/remote'
import {
  SEPARATOR,
  getCLOSE_THIS,
  getCLOSE_OTHERS,
  getCLOSE_SAVED,
  getCLOSE_ALL,
  getRENAME,
  getCOPY_PATH,
  getSHOW_IN_FOLDER
} from './menuItems'
import { TEMPLATES } from 'common/templates'
import { t } from '../../i18n'
import { askForNewDocument } from '@/util/newDocument'

export const showContextMenu = (event, tab) => {
  const menu = new RemoteMenu()
  const win = getCurrentWindow()
  const { pathname } = tab
  // 动态获取菜单项以确保翻译正确
  const closeThis = getCLOSE_THIS()
  const closeOthers = getCLOSE_OTHERS()
  const closeSaved = getCLOSE_SAVED()
  const closeAll = getCLOSE_ALL()
  const rename = getRENAME()
  const copyPath = getCOPY_PATH()
  const showInFolder = getSHOW_IN_FOLDER()

  const CONTEXT_ITEMS = [closeThis, closeOthers, closeSaved, closeAll, SEPARATOR, rename, copyPath, showInFolder]
  const FILE_CONTEXT_ITEMS = [rename, copyPath, showInFolder]

  FILE_CONTEXT_ITEMS.forEach(item => {
    item.enabled = !!pathname
  })

  CONTEXT_ITEMS.forEach(item => {
    const menuItem = new RemoteMenuItem(item)
    menuItem._tabId = tab.id
    menu.append(menuItem)
  })
  menu.popup([{ window: win, x: event.clientX, y: event.clientY }])
}

// A right-click on the tab bar's "+": the templates a new document can start from.
export const showNewDocumentMenu = (event) => {
  const menu = new RemoteMenu()
  for (const template of TEMPLATES) {
    menu.append(new RemoteMenuItem({
      label: t(template.labelKey) + '…',
      click: () => askForNewDocument(template.id)
    }))
  }
  menu.popup([{ window: getCurrentWindow(), x: event.clientX, y: event.clientY }])
}
