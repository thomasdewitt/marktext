import { app } from 'electron'
import * as actions from '../actions/file'
import { showAboutDialog } from '../actions/help'
import { userSetting } from '../actions/marktext'
import { isOsx } from '../../config'
import { t } from '../../i18n'
import { TEMPLATES } from 'common/templates'

export default function (keybindings, userPreference, recentlyUsedFiles) {
  const { autoSave } = userPreference.getAll()
  const fileMenu = {
    label: t('menu.file.file'),
    submenu: [
      {
        label: t('menu.file.newTab'),
        accelerator: keybindings.getAccelerator('file.new-tab'),
        click(menuItem, browserWindow) {
          actions.newBlankTab(browserWindow)
        }
      },
      {
        label: t('menu.file.newWindow'),
        accelerator: keybindings.getAccelerator('file.new-window'),
        click(menuItem, browserWindow) {
          actions.newEditorWindow()
        }
      },
      {
        label: t('menu.file.newFromTemplate'),
        submenu: TEMPLATES.map((template) => ({
          label: t(template.labelKey) + '…',
          click(menuItem, browserWindow) {
            actions.newDocumentFromTemplate(browserWindow, template.id)
          }
        }))
      },
      {
        type: 'separator'
      },
      {
        label: t('menu.file.openFile'),
        accelerator: keybindings.getAccelerator('file.open-file'),
        click(menuItem, browserWindow) {
          actions.openFile(browserWindow)
        }
      },
      {
        label: t('menu.file.openFolder'),
        accelerator: keybindings.getAccelerator('file.open-folder'),
        click(menuItem, browserWindow) {
          actions.openFolder(browserWindow)
        }
      },
      {
        label: t('menu.file.openBlogPost'),
        click(menuItem, browserWindow) {
          actions.openBlogPost(browserWindow)
        }
      }
    ]
  }

  if (!isOsx) {
    const recentlyUsedMenu = {
      label: t('menu.file.openRecent'),
      submenu: []
    }

    for (const item of recentlyUsedFiles) {
      recentlyUsedMenu.submenu.push({
        label: item,
        click(menuItem, browserWindow) {
          actions.openFileOrFolder(browserWindow, menuItem.label)
        }
      })
    }

    recentlyUsedMenu.submenu.push(
      {
        type: 'separator',
        visible: recentlyUsedFiles.length > 0
      },
      {
        label: t('menu.file.clearRecentlyUsed'),
        enabled: recentlyUsedFiles.length > 0,
        click(menuItem, browserWindow) {
          actions.clearRecentlyUsed()
        }
      }
    )
    fileMenu.submenu.push(recentlyUsedMenu)
  } else {
    fileMenu.submenu.push({
      role: 'recentdocuments',
      submenu: [
        {
          role: 'clearrecentdocuments'
        }
      ]
    })
  }

  fileMenu.submenu.push(
    {
      type: 'separator'
    },
    {
      id: 'file.save',
      label: t('menu.file.save'),
      accelerator: keybindings.getAccelerator('file.save'),
      click(menuItem, browserWindow) {
        actions.save(browserWindow)
      }
    },
    {
      label: t('menu.file.saveAs'),
      accelerator: keybindings.getAccelerator('file.save-as'),
      click(menuItem, browserWindow) {
        actions.saveAs(browserWindow)
      }
    },
    {
      label: t('menu.file.autoSave'),
      type: 'checkbox',
      checked: autoSave,
      id: 'autoSaveMenuItem',
      click(menuItem, browserWindow) {
        actions.autoSave(menuItem, browserWindow)
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.moveTo'),
      accelerator: keybindings.getAccelerator('file.move-file'),
      click(menuItem, browserWindow) {
        actions.moveTo(browserWindow)
      }
    },
    {
      label: t('menu.file.rename'),
      accelerator: keybindings.getAccelerator('file.rename-file'),
      click(menuItem, browserWindow) {
        actions.rename(browserWindow)
      }
    },
    {
      type: 'separator'
    },
    {
      label: t('menu.file.export'),
      submenu: [
        {
          label: t('menu.file.exportHtml'),
          click(menuItem, browserWindow) {
            actions.exportFile(browserWindow, 'styledHtml')
          }
        },
        {
          label: t('menu.file.exportBlogPost'),
          click(menuItem, browserWindow) {
            actions.exportFile(browserWindow, 'blogPost')
          }
        },
        {
          label: t('menu.file.exportPdf'),
          accelerator: keybindings.getAccelerator('file.export-file.pdf'),
          click(menuItem, browserWindow) {
            actions.exportFile(browserWindow, 'pdf')
          }
        }
      ]
    },
    {
      label: t('menu.file.print'),
      accelerator: keybindings.getAccelerator('file.print'),
      click(menuItem, browserWindow) {
        actions.printDocument(browserWindow)
      }
    },
    {
      type: 'separator',
      visible: !isOsx
    },
    {
      label: t('menu.file.preferences'),
      accelerator: keybindings.getAccelerator('file.preferences'),
      visible: !isOsx,
      click() {
        userSetting()
      }
    },
    {
      label: t('menu.marktext.about'),
      visible: !isOsx, // there it is in the app's own menu
      click(menuItem, browserWindow) {
        showAboutDialog(browserWindow)
      }
    },
    {
      type: 'separator'
    },
    {
      id: 'file.close-tab',
      label: t('menu.file.closeTab'),
      accelerator: keybindings.getAccelerator('file.close-tab'),
      click(menuItem, browserWindow) {
        actions.closeTab(browserWindow)
      }
    },
    {
      id: 'file.close-window',
      label: t('menu.file.closeWindow'),
      accelerator: keybindings.getAccelerator('file.close-window'),
      click(menuItem, browserWindow) {
        actions.closeWindow(browserWindow)
      }
    },
    {
      type: 'separator',
      visible: !isOsx
    },
    {
      label: t('menu.file.quit'),
      accelerator: keybindings.getAccelerator('file.quit'),
      visible: !isOsx,
      click: app.quit
    }
  )
  return fileMenu
}
