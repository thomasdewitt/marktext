// What each window last knew a file to hold: what it read, wrote, or was told
// of a change. A change event whose file still holds that is the echo of our
// own save, or no change at all, and is not news; anything else is, however
// soon after a save it comes. Before a save, the same comparison tells whether
// another program has written the file since. And when both the writer and
// another program changed a document, it is the text the two began from
// (store/documents/onDisk.js merges them).

import fsPromises from 'fs/promises'

// By window, then by path: { bytes, report }, the file's bytes and the number
// of the report that told the window of them (0 for what it read or wrote).
const known = new Map()
let reports = 0

const entryOf = (windowId, pathname) => known.get(windowId)?.get(pathname)
const setEntry = (windowId, pathname, entry) => {
  if (!known.has(windowId)) known.set(windowId, new Map())
  known.get(windowId).set(pathname, entry)
}

/** The window now knows the file to hold `bytes`. */
export const noteContent = (windowId, pathname, bytes) => {
  setEntry(windowId, pathname, { bytes, report: entryOf(windowId, pathname)?.report ?? 0 })
}

/** The window is being told that the file now holds `bytes`. Returns the report's number. */
export const noteReport = (windowId, pathname, bytes) => {
  setEntry(windowId, pathname, { bytes, report: ++reports })
  return reports
}

/**
 * Whether the window was told of a change of the file after report `seen`: a
 * save made before that news arrived does not have the other program's text.
 */
export const isReportedSince = (windowId, pathname, seen) => (entryOf(windowId, pathname)?.report ?? 0) > seen

/** The bytes the window last knew the file to hold, or null. */
export const knownContent = (windowId, pathname) => entryOf(windowId, pathname)?.bytes ?? null

/** Whether these bytes are what the window already knows the file to hold. */
export const isKnownContent = (windowId, pathname, bytes) => !!knownContent(windowId, pathname)?.equals(bytes)

/** The file is gone, or no longer open in the window. */
export const forgetContent = (windowId, pathname) => known.get(windowId)?.delete(pathname)

/** The window is gone. */
export const forgetWindow = (windowId) => known.delete(windowId)

/** The file has another name. What is already known under that name (a Save As wrote it) stays. */
export const moveContent = (windowId, from, to) => {
  const entry = entryOf(windowId, from)
  if (entry && !entryOf(windowId, to)) setEntry(windowId, to, entry)
}

/** Whether another program has written the file since the window last knew it. */
export const isChangedOutside = async (windowId, pathname) => {
  if (!knownContent(windowId, pathname)) return false
  try {
    return !isKnownContent(windowId, pathname, await fsPromises.readFile(pathname))
  } catch {
    return false // gone or unreadable: nothing there to lose
  }
}
