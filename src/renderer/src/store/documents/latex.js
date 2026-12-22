// The PDF of a tab's LaTeX document: asking for builds and keeping their news
// on the tabs (actions of the editor store). What a build is given and how its
// result is kept is in ../latexBuilds.js; `tab.latex` is the record.

import { EMPTY_LATEX_BUILD, LIVE_BUILD_DELAY_MS, afterBuild, tabsOfBuild, tabsToBuild, unsavedInputs } from '../latexBuilds'
import { ipc } from './ipc'

// By tab id: the timer of a build waiting for the typing to pause.
const liveBuildTimers = new Map()

/** Drop a tab's waiting build. */
export const cancelLiveBuild = (tabId) => {
  clearTimeout(liveBuildTimers.get(tabId))
  liveBuildTimers.delete(tabId)
}

export const latexActions = {
  LISTEN_FOR_LATEX_BUILDS() {
    ipc.subscribe('mt::latex-build-started', (_, { tabId }) => {
      const asked = this.tabs.find((f) => f.id === tabId)
      if (!asked) return
      for (const tab of tabsOfBuild(this.tabs, tabId, asked.latex && asked.latex.root)) {
        tab.latex = { ...EMPTY_LATEX_BUILD, ...tab.latex, building: true }
      }
    })

    ipc.subscribe('mt::latex-built', (_, { tabId, pathname, ...result }) => {
      // A build asked for before a Save As or a rename is of another file.
      const asked = this.tabs.find((f) => f.id === tabId)
      if (asked && asked.pathname !== pathname) return
      for (const tab of tabsOfBuild(this.tabs, tabId, result.root)) {
        tab.latex = afterBuild(tab.latex, result)
      }
    })

    // A file the document reads changed on disk. One open in a tab is built
    // from there, once the tab has its new text.
    ipc.subscribe('mt::latex-input-changed', (_, { root, files }) => {
      const isOpen = (file) => this.tabs.some((tab) => tab.pathname && window.fileUtils.isSamePathSync(tab.pathname, file))
      if (files.every(isOpen)) return
      this.BUILD_LATEX(this.tabs.find((tab) => tab.latex && tab.latex.root === root))
    })
  },

  /**
   * Build the LaTeX document a tab's text goes into, from what the editor
   * holds now (see latexBuilds.js). Nothing happens for a tab that no
   * LaTeX document reads. `automatic`: it was auto save that saved the text.
   */
  BUILD_LATEX(tab, { automatic = false } = {}) {
    if (!tab) return
    cancelLiveBuild(tab.id)
    const targets = tabsToBuild(this.tabs, tab)
    if (!targets.length) return
    const unsaved = unsavedInputs(this.tabs)
    for (const target of targets) {
      window.electron.ipcRenderer.invoke('mt::latex-build', { tabId: target.id, pathname: target.pathname, unsaved, automatic })
    }
  },

  /** The same a moment after the last edit, so that the PDF follows the typing. */
  BUILD_LATEX_SOON(tab) {
    if (!tabsToBuild(this.tabs, tab).length) return
    const { id } = tab
    cancelLiveBuild(id)
    liveBuildTimers.set(
      id,
      setTimeout(() => this.BUILD_LATEX(this.tabs.find((t) => t.id === id)), LIVE_BUILD_DELAY_MS)
    )
  }
}
