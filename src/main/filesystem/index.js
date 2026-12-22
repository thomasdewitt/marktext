import { readlinkSync, outputFile, ensureDir, rename, remove } from 'fs-extra'
import fsPromises from 'fs/promises'
import { constants as fsConstants } from 'fs'
import path from 'path'
import { isDirectory, isFile, isSymbolicLink } from 'common/filesystem'
import { inTurn } from './inTurn'

/**
 * Normalize the path into an absolute path and resolves the link target if needed.
 *
 * @param {string} pathname The path or link path.
 * @returns {string} Returns the absolute path and resolved link. If the link target
 *                   cannot be resolved, an empty string is returned.
 */
export const normalizeAndResolvePath = (pathname) => {
  if (isSymbolicLink(pathname)) {
    const absPath = path.dirname(pathname)
    const targetPath = path.resolve(absPath, readlinkSync(pathname))
    if (isFile(targetPath) || isDirectory(targetPath)) {
      return path.resolve(targetPath)
    }
    console.error(`Cannot resolve link target "${pathname}" (${targetPath}).`)
    return ''
  }
  return path.resolve(pathname)
}

export const writeFile = (pathname, content, extension, options = 'utf-8') => {
  if (!pathname) {
    return Promise.reject(new Error('[ERROR] Cannot save file without path.'))
  }
  pathname = !extension || pathname.endsWith(extension) ? pathname : `${pathname}${extension}`

  return outputFile(pathname, content, options)
}

/**
 * Atomically write a file: write to a sibling temp file, fsync, then
 * rename over the target. If anything fails, leave the original file
 * intact and clean up the temp.
 *
 * Use this instead of `writeFile` for user-authored content (markdown
 * documents) so a crash or power loss mid-write can't truncate the
 * existing file on disk. Writes of the same file happen in the order they were
 * asked for.
 *
 * @param {string} pathname Absolute path to write.
 * @param {Buffer|string} content
 * @param {string} [extension] If set and `pathname` does not already end
 *   in it, the extension is appended.
 */
export const atomicWriteFile = async (pathname, content, extension) => {
  if (!pathname) {
    throw new Error('[ERROR] Cannot save file without path.')
  }
  const target = !extension || pathname.endsWith(extension) ? pathname : `${pathname}${extension}`
  return inTurn(path.resolve(target), () => replaceFile(target, content))
}

const replaceFile = async (pathname, content) => {
  // A direct write to a read-only file would have failed with EACCES,
  // but rename only needs write permission on the parent directory — so
  // without an explicit check, we'd silently replace a read-only file
  // and drop its mode bits in the process. Mirror the old semantics:
  // fail when the target exists but is not user-writable, and preserve
  // its mode across the rename.
  let existingMode
  try {
    await fsPromises.access(pathname, fsConstants.W_OK)
    const st = await fsPromises.stat(pathname)
    existingMode = st.mode
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }

  const dir = path.dirname(pathname)
  await ensureDir(dir)

  // The temp file MUST live in the same directory so the rename is a
  // single-fs operation (atomic on POSIX, best-effort on Windows).
  const tempPath = path.join(
    dir,
    `.${path.basename(pathname)}.${process.pid}.${Date.now()}.tmp`
  )

  let handle
  try {
    handle = await fsPromises.open(tempPath, 'w')
    await handle.writeFile(content)
    // fsync to force the data to disk before we swap the file in. Without
    // this, a power loss after rename can leave a zero-byte target on
    // some filesystems.
    await handle.sync()
    if (existingMode !== undefined) {
      await handle.chmod(existingMode)
    }
  } catch (err) {
    if (handle) await handle.close().catch(() => {})
    await remove(tempPath).catch(() => {})
    throw err
  }
  await handle.close()

  try {
    await rename(tempPath, pathname)
  } catch (err) {
    await remove(tempPath).catch(() => {})
    throw err
  }
}
