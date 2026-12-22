// Work on one file at a time: tasks given for the same path run one after
// another, in the order they were asked for, and tasks for different paths run
// side by side. Without this, two saves in quick succession (auto save and
// Ctrl+S) race, and the older text can be the one left on disk; and a rename
// can overtake a save, which then brings the old file back.

// By path: the last task asked for, settled whether it worked or not.
const tails = new Map()

/**
 * Run `task` once everything asked for earlier on `pathname` is over.
 *
 * @param {string} pathname Absolute path.
 * @param {() => Promise<T>} task
 * @returns {Promise<T>} What the task resolves to, or its error.
 * @template T
 */
export const inTurn = (pathname, task) => {
  const result = (tails.get(pathname) || Promise.resolve()).then(() => task())
  const tail = result.catch(() => {}).then(() => {
    if (tails.get(pathname) === tail) tails.delete(pathname)
  })
  tails.set(pathname, tail)
  return result
}
