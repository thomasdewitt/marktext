// The notices drawn over a tab's text (actions of the editor store).

import log from 'electron-log'
import { i18n } from '../../i18n'

export const notificationActions = {
  /**
   * Push a tab specific notification on stack that never disappears.
   */
  pushTabNotification(data) {
    const defaultAction = () => {}
    const { tabId, msg } = data
    const action = data.action || defaultAction
    const showConfirm = data.showConfirm || false
    const style = data.style || 'info'
    // Whether only one notification should exist.
    const exclusiveType = data.exclusiveType || ''

    const tab = this.tabs.find((t) => t.id === tabId)
    if (!tab) {
      log.error(i18n.global.t('store.editor.tabNotFound'))
      return
    }

    const { notifications } = tab

    // Remove the old notification if only one should exist.
    if (exclusiveType) {
      const index = notifications.findIndex((n) => n.exclusiveType === exclusiveType)
      if (index >= 0) {
        // Reorder current notification
        notifications.splice(index, 1)
      }
    }

    // Push new notification on stack.
    notifications.push({
      msg,
      showConfirm,
      style,
      exclusiveType,
      action
    })
  },

  clearTabNotifications(tabId, exclusiveType) {
    const tab = this.tabs.find((t) => t.id === tabId)
    if (!tab || !Array.isArray(tab.notifications) || !exclusiveType) {
      return
    }

    tab.notifications = tab.notifications.filter((n) => n.exclusiveType !== exclusiveType)
  }
}
