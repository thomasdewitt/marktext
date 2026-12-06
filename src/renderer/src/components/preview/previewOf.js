// What the preview of a tab shows. A document has at most one preview, and it
// belongs to the document: the page a blog post is written to, or the PDF a
// LaTeX document compiles to.
//
// A preview is plain data, because it is also sent to the preview's own
// window (see src/main/preview):
//
//   { kind: 'page', path, revision, held, title }
//   { kind: 'pdf',  path, revision, building, title }
//
// `path` is the file shown (null for a LaTeX document that has not produced
// a PDF yet), `revision` changes whenever that file was written again, and
// `title` is the document's file name.

import { kindOfTab } from 'common/filesystem/documentKind'

/** The paired page of a tab, or null (`blogPost` is missing on older tabs). */
export const pairedPage = (file) => (file && file.blogPost && file.blogPost.htmlPath) || null

/** The preview of a tab, or null when its document has none. */
export const previewOf = (tab) => {
  if (!tab) return null
  const title = tab.filename || ''
  const page = pairedPage(tab)
  if (page) {
    return { kind: 'page', path: page, revision: tab.blogPost.revision || 0, held: !!tab.blogPost.held, title }
  }
  if (kindOfTab(tab) === 'latex') {
    const latex = tab.latex || {}
    return { kind: 'pdf', path: latex.pdf || null, revision: latex.revision || 0, building: !!latex.building, title }
  }
  return null
}
