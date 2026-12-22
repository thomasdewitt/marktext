// Renderer side of blog-post pairing. The editor store keeps the visible
// state on each tab (`tab.blogPost = { htmlPath, held, revision }`, read by
// the preview pane); this module holds what only the syncing needs and does
// the rendering. All reading and writing of files happens in the main process
// (main/filesystem/blogPostSync.js).

import log from 'electron-log'
import ExportHtml from '@/export/exportHtml'
import { readBlogHtml } from 'common/blogPostFrontMatter'

const invoke = (channel, ...args) => window.electron.ipcRenderer.invoke(channel, ...args)

/** The absolute path of the page a note names, or null. */
export const pairedPagePath = (mdPath, markdown) => {
  const relative = mdPath ? readBlogHtml(markdown) : null
  return relative ? window.path.resolve(window.path.dirname(mdPath), relative) : null
}

/** A short name for a page: its folder and file name (posts are <slug>/index.html). */
export const pageLabel = (htmlPath) =>
  `${window.path.basename(window.path.dirname(htmlPath))}/${window.path.basename(htmlPath)}`

/**
 * The page title and article body for `markdown`, rendered the way "Export
 * as Blog Post" renders them, with the user's markdown options.
 */
export const renderPost = async (markdown, preferences) => {
  const { title, body } = await exporter(markdown, preferences).renderBlogPostBody()
  return { title, body }
}

// The markdown options come from the preferences of the same names.
const exporter = (markdown, preferences) =>
  new ExportHtml(markdown, {
    superSubScript: preferences.superSubScript,
    footnote: preferences.footnote,
    isGitlabCompatibilityEnabled: preferences.isGitlabCompatibilityEnabled
  })

// Per tab: the note text as last written to disk (what "overwrite" renders
// from), and the title the page was last written or checked with (so a
// changed title is replaced only where the page still shows the old one).
const lastSaved = new Map()
const lastTitle = new Map()
// Per tab: the tail of its queue of page syncs, so two saves in quick
// succession never read and write the page at the same time.
const queues = new Map()

export const rememberSaved = (tabId, markdown) => lastSaved.set(tabId, markdown)
export const savedMarkdown = (tabId) => lastSaved.get(tabId)

export const forgetTab = (tabId) => {
  cancelShowUnsaved(tabId)
  dropUnsaved(tabId)
  lastSaved.delete(tabId)
  lastTitle.delete(tabId)
  queues.delete(tabId)
}

// --- The page as the editor holds the note ----------------------------------
//
// Between an edit and the next save, the preview shows the page with the
// note's text as the editor holds it: rendered a moment after the typing
// pauses and handed to the main process, which serves it in place of the
// page's body (src/main/blogPreview). Nothing is written. A save, or a
// question about the page, drops it (an edit made since is shown again a
// moment later), and so does closing the tab.

// How long after the last edit the page is rendered and shown. Longer than
// the PDF's pause (latexBuilds.js), because the render runs on the editor's
// thread: about 25 ms for a long post, 55 ms for one with twenty plots and
// much math, which should fall in a pause for thought, not between words.
export const LIVE_PAGE_DELAY_MS = 1000

// By tab: the timer waiting for the typing to pause, the number of the
// latest render (a render that a newer one or a save overtook is dropped),
// and the page given unsaved text.
const liveTimers = new Map()
const liveRenders = new Map()
const liveShown = new Map()

/** The tab's text is saved: it needs no showing as unsaved. */
export const cancelShowUnsaved = (tabId) => {
  clearTimeout(liveTimers.get(tabId))
  liveTimers.delete(tabId)
}

/**
 * Stop showing a tab's unsaved text, and drop the renders under way: its
 * page is shown as on disk again.
 */
export const dropUnsaved = (tabId) => {
  liveRenders.set(tabId, (liveRenders.get(tabId) || 0) + 1)
  const htmlPath = liveShown.get(tabId)
  if (!htmlPath) return Promise.resolve()
  liveShown.delete(tabId)
  return invoke('mt::blog-preview-show', { htmlPath, body: null })
}

/**
 * A moment after the last call for the tab, render its text (`markdownOf()`,
 * read then; null if the tab went) and have the preview show it as the
 * page. `onShown` is called once it is there to be loaded.
 */
export const showUnsavedSoon = (tabId, { htmlPath, markdownOf, preferences, onShown }) => {
  clearTimeout(liveTimers.get(tabId))
  liveTimers.set(
    tabId,
    setTimeout(async () => {
      liveTimers.delete(tabId)
      const render = (liveRenders.get(tabId) || 0) + 1
      liveRenders.set(tabId, render)
      const markdown = markdownOf()
      if (markdown === null) return
      try {
        const { title, body } = await renderPost(markdown, preferences)
        if (liveRenders.get(tabId) !== render) return
        liveShown.set(tabId, htmlPath)
        await invoke('mt::blog-preview-show', { htmlPath, title, body })
        if (liveRenders.get(tabId) === render) onShown()
      } catch (error) {
        log.error('Blog post: the unsaved text could not be shown:', error)
      }
    }, LIVE_PAGE_DELAY_MS)
  )
}

/**
 * Render `markdown` and ask the main process to check or update the page.
 * Resolves to the main process's answer (see syncPage) plus `title`.
 */
export const syncWithPage = (tabId, { htmlPath, markdown, mode, preferences }) => {
  const run = async () => {
    const { title, body } = await renderPost(markdown, preferences)
    // null lets the main process take the page's own heading as the old title.
    const oldTitle = lastTitle.has(tabId) ? lastTitle.get(tabId) : null
    const result = await invoke('mt::blog-post-sync', { htmlPath, body, title, oldTitle, mode })
    // The page now shows the note as saved, or is held back: either way,
    // the preview shows what is on disk.
    if (mode !== 'check') await dropUnsaved(tabId)
    if (['ok', 'written', 'unchanged'].includes(result.status)) {
      lastTitle.set(tabId, title)
    }
    return { ...result, title }
  }
  const tail = (queues.get(tabId) || Promise.resolve()).then(run, run)
  queues.set(tabId, tail.catch(() => {}))
  return tail
}

/** Ask the main process to pick a file. Resolves to a path or null. */
export const choosePath = (kind, defaultPath) => invoke('mt::blog-post-choose', { kind, defaultPath })

export const createNote = (mdPath) => invoke('mt::blog-post-create-note', mdPath)

export const readNote = (mdPath) => invoke('mt::blog-post-read-note', mdPath)

export const pairNote = (mdPath, htmlPath) => invoke('mt::blog-post-pair', { mdPath, htmlPath })

/**
 * Build a new page from the note the way "Export as Blog Post" does, and write
 * it. With `onlyIfMissing`, a file already at `htmlPath` is left alone and
 * this fails.
 */
export const createPage = async (mdPath, htmlPath, preferences, { onlyIfMissing = false } = {}) => {
  const { markdown } = await readNote(mdPath)
  const page = await exporter(markdown, preferences).generateBlogPost()
  await invoke('mt::blog-post-create', { htmlPath, page, onlyIfMissing })
}
