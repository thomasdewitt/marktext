// What a build of a LaTeX document is given, and how its result is kept on
// the tabs. The builds themselves are made in the main process
// (src/main/latex).
//
// A document is built when one of its files opens, when one is saved, and a
// moment after each edit, from the text the editor holds. So the PDF follows
// the writing, saved or not, and the files on disk change only on a save.

import { kindOfTab } from 'common/filesystem/documentKind'

// How long after the last edit a build starts. Short, because the build
// itself (a second or more) is the larger part of the wait, and builds of
// one document never overlap.
export const LIVE_BUILD_DELAY_MS = 400

export const EMPTY_LATEX_BUILD = Object.freeze({
  building: false,
  ok: true,
  root: null,
  pdf: null,
  pdfChangedAt: null,
  revision: 0,
  errors: [],
  warnings: [],
  failure: null
})

// The options a save writes a tab's text with, as plain data (a tab is a
// reactive object, which cannot be sent to the main process).
const saveOptions = ({ encoding, lineEnding, adjustLineEndingOnSave }) =>
  JSON.parse(JSON.stringify({ encoding, lineEnding, adjustLineEndingOnSave }))

// A file that a LaTeX build reads: the document's own `.tex` files and the
// plain-text files beside them (`.sty`, `.cls`, `.bib`).
const isBuildInput = (tab) => !!tab.pathname && kindOfTab(tab) !== 'markdown'

/**
 * The open files with unsaved changes, as a build takes them: the editor's
 * text and the options a save would write it with.
 */
export const unsavedInputs = (tabs) =>
  tabs
    .filter((tab) => isBuildInput(tab) && !tab.isSaved)
    .map((tab) => ({ pathname: tab.pathname, text: tab.markdown, options: saveOptions(tab) }))

/**
 * The tabs to ask a build for when `tab` changed: itself for a `.tex`. A
 * `.sty` or `.bib` may be used by any open document, so each is built, by
 * way of one of its tabs.
 */
export const tabsToBuild = (tabs, tab) => {
  if (!isBuildInput(tab)) return []
  if (kindOfTab(tab) === 'latex') return [tab]
  const byDocument = new Map()
  for (const other of tabs) {
    if (!other.pathname || kindOfTab(other) !== 'latex') continue
    // Before its first build a tab's document is not known; it stands alone.
    const document = (other.latex && other.latex.root) || other.pathname
    if (!byDocument.has(document)) byDocument.set(document, other)
  }
  return [...byDocument.values()]
}

/** The tabs a build's news is for: the one that asked, and every other tab of the same document. */
export const tabsOfBuild = (tabs, tabId, root) =>
  tabs.filter((tab) => tab.id === tabId || (!!root && !!tab.latex && tab.latex.root === root))

/** A tab's build record after a build ended with `result` (see `LatexBuilder.build`). */
export const afterBuild = (previous, result) => {
  const before = previous || EMPTY_LATEX_BUILD
  if (result.failure) return { ...before, building: false, ok: false, failure: result.failure }
  const { ok, root, pdf, pdfChangedAt, errors, warnings } = result
  return {
    building: false,
    ok,
    root,
    pdf,
    pdfChangedAt,
    // A new revision is a PDF to draw again.
    revision: before.revision + (pdf && (pdf !== before.pdf || pdfChangedAt !== before.pdfChangedAt) ? 1 : 0),
    errors,
    warnings,
    failure: null
  }
}
