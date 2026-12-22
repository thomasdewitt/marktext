// The pairing of a tab's note with its blog page (actions of the editor store).

import log from 'electron-log'
import bus from '../../bus'
import { i18n } from '../../i18n'
import { usePreferencesStore } from '../preferences'
import {
  cancelShowUnsaved,
  pairedPagePath,
  rememberSaved,
  savedMarkdown,
  forgetTab,
  pageLabel,
  showUnsavedSoon,
  syncWithPage
} from '../../components/blogPost/pairing'
import { ipc } from './ipc'

export const blogPostActions = {
  // --- blog-post pairing -------------------------------------------------
  //
  // A note with `blog_html` in its front matter is paired with that page:
  // every save of the note rewrites the page's article body (and only
  // that). `tab.blogPost` is { htmlPath, held, revision }: `held` is true
  // while a question about the page is unanswered or after choosing to
  // hold, and then saves leave the page alone; `revision` goes up by one
  // after every write of the page, and whenever the preview has the note's
  // unsaved text to show, for the preview pane to reload on.

  /** Pair `tab` with the page its text names, or unpair it if none. */
  BLOG_POST_ATTACH(tab) {
    if (!tab) return
    const htmlPath = pairedPagePath(tab.pathname, tab.markdown)
    if (!htmlPath) {
      if (tab.blogPost) this.clearTabNotifications(tab.id, 'blog_post')
      tab.blogPost = null
      forgetTab(tab.id)
      return
    }
    rememberSaved(tab.id, tab.markdown)
    if (tab.blogPost && tab.blogPost.htmlPath === htmlPath) return
    tab.blogPost = { htmlPath, held: false, revision: 0 }
    // Look once on open: has the page's body been edited since MarkText
    // last wrote it?
    this.BLOG_POST_SYNC(tab.id, 'check')
  },

  /** Another program wrote the tab's note, which now holds `markdown`: its page follows as after a save. */
  BLOG_POST_FOLLOW_DISK(tab, markdown) {
    if (!tab.blogPost) return
    rememberSaved(tab.id, markdown)
    if (!tab.blogPost.held) this.BLOG_POST_SYNC(tab.id, 'save')
  },

  LISTEN_FOR_BLOG_POST() {
    // The main process wrote a note that names a page (any save route).
    // `markdown` is null when the saved text names no page.
    ipc.subscribe('mt::blog-post-note-saved', (_, { id, pathname, markdown, automatic }) => {
      const tab = this.tabs.find((t) => t.id === id)
      if (!tab) return
      const htmlPath = markdown === null ? null : pairedPagePath(pathname, markdown)
      if (!htmlPath) {
        // The key was taken out of the note: it is no longer paired.
        if (tab.blogPost) {
          this.clearTabNotifications(id, 'blog_post')
          tab.blogPost = null
          forgetTab(id)
        }
        return
      }
      rememberSaved(id, markdown)
      if (markdown === tab.markdown) cancelShowUnsaved(id)
      if (!tab.blogPost || tab.blogPost.htmlPath !== htmlPath) {
        tab.blogPost = { htmlPath, held: false, revision: 0 }
      }
      if (!tab.blogPost.held) {
        this.BLOG_POST_SYNC(id, 'save', { automatic })
      }
    })
  },

  /**
   * Check or update the tab's page from the note as last saved.
   * `automatic`: it was auto save that saved the note.
   * mode: 'check' | 'save' | 'overwrite' (see main/filesystem/blogPostSync.js).
   */
  async BLOG_POST_SYNC(tabId, mode, { automatic = false } = {}) {
    const tab = this.tabs.find((t) => t.id === tabId)
    if (!tab || !tab.blogPost) return
    const { htmlPath } = tab.blogPost
    let result
    try {
      result = await syncWithPage(tabId, {
        htmlPath,
        markdown: savedMarkdown(tabId),
        mode,
        preferences: usePreferencesStore()
      })
    } catch (err) {
      log.error('Blog post sync failed:', err)
      result = { status: 'error', reason: err.message }
    }

    // The tab may have been closed or re-paired while the page was read.
    if (!tab.blogPost || tab.blogPost.htmlPath !== htmlPath) return

    // Half a page's name, saved while it is being typed, is no reason to ask.
    if (automatic && result.status === 'missing') return

    const { t } = i18n.global
    const page = pageLabel(htmlPath)
    switch (result.status) {
      case 'written':
        tab.blogPost.revision++
      // fall through
      case 'ok':
      case 'unchanged':
        if (mode !== 'check') tab.blogPost.held = false
        if (!tab.blogPost.held) this.clearTabNotifications(tabId, 'blog_post')
        return
      case 'drift':
      case 'unmarked':
      case 'missing':
      case 'refused':
      case 'error':
        tab.blogPost.held = true
        this.pushTabNotification({
          tabId,
          msg: t('blogPost.heldNotice', { page }),
          style: result.status === 'drift' || result.status === 'unmarked' ? 'warn' : 'crit',
          exclusiveType: 'blog_post'
        })
        bus.emit('blog-post:ask', {
          tabId,
          kind: result.status,
          htmlPath,
          mdPath: tab.pathname,
          diff: result.diff || null,
          reason: result.reason || ''
        })
        return
      default:
        log.error(`BLOG_POST_SYNC: unknown status "${result.status}"`)
    }
  },

  /** Hold saves to the page (true), or resume them (false: check and write now). */
  BLOG_POST_HOLD(tabId, held) {
    const tab = this.tabs.find((t) => t.id === tabId)
    if (!tab || !tab.blogPost) return
    if (held) {
      tab.blogPost.held = true
      const htmlPath = tab.blogPost.htmlPath
      const page = pageLabel(htmlPath)
      this.pushTabNotification({
        tabId,
        msg: i18n.global.t('blogPost.heldNotice', { page }),
        style: 'warn',
        exclusiveType: 'blog_post'
      })
    } else {
      this.BLOG_POST_SYNC(tabId, 'save')
    }
  },

  /** A moment after an edit, the preview shows the page with the note's unsaved text (see pairing.js). */
  BLOG_POST_SHOW_SOON(tab) {
    if (!tab.blogPost || tab.blogPost.held) return
    const { id } = tab
    const { htmlPath } = tab.blogPost
    const paired = () => {
      const now = this.tabs.find((t) => t.id === id)
      return now && now.blogPost && now.blogPost.htmlPath === htmlPath && !now.blogPost.held ? now : null
    }
    showUnsavedSoon(id, {
      htmlPath,
      markdownOf: () => (paired() ? paired().markdown : null),
      preferences: usePreferencesStore(),
      onShown: () => {
        if (paired()) paired().blogPost.revision++
      }
    })
  }
}
