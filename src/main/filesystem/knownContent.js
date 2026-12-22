// What each window last knew a file to hold: what it read, wrote, or was told
// of a change. A change event whose file still holds that is the echo of our
// own save, or no change at all, and is not news; anything else is, however
// soon after a save it comes. Before a save, the same comparison tells whether
// another program has written the file since.

import { createHash } from 'crypto'
import fsPromises from 'fs/promises'

const known = new Map()
const keyOf = (windowId, pathname) => `${windowId}\0${pathname}`

export const fingerprint = (bytes) => createHash('sha1').update(bytes).digest('base64')

/** The window now knows the file to hold `bytes`. */
export const noteContent = (windowId, pathname, bytes) => known.set(keyOf(windowId, pathname), fingerprint(bytes))

/** Whether these bytes are what the window already knows the file to hold. */
export const isKnownContent = (windowId, pathname, bytes) => known.get(keyOf(windowId, pathname)) === fingerprint(bytes)

/** The file is gone, or no longer open in the window. */
export const forgetContent = (windowId, pathname) => known.delete(keyOf(windowId, pathname))

/** Whether another program has written the file since the window last knew it. */
export const isChangedOutside = async (windowId, pathname) => {
  if (!known.has(keyOf(windowId, pathname))) return false
  try {
    return !isKnownContent(windowId, pathname, await fsPromises.readFile(pathname))
  } catch {
    return false // gone or unreadable: nothing there to lose
  }
}
