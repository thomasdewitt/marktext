// Where LaTeX's build files go: one folder per root document, in the user's
// cache folder, never beside the `.tex`. A folder is kept between builds
// (latexmk rebuilds much faster with its old files around) and removed once
// its document has not been built for `MAX_AGE_DAYS`.
//
//   ~/.cache/marktext/latex/                 (Linux; see `cacheRoot`)
//     main-3f9c2ab41d07/
//       source.txt       the root document's path, for whoever looks in here
//       last-used        touched by every build; its mtime is the folder's age
//       main.aux, main.log, main.pdf, main.synctex.gz, ...
//       source/          the text being compiled (sourceCopy.js)
//       shown/           the build a preview shows (shown.js)

import crypto from 'crypto'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'

export const MAX_AGE_DAYS = 60

const SOURCE_FILE = 'source.txt'
const STAMP_FILE = 'last-used'

/**
 * The folder that holds every document's build folder.
 * `MARKTEXT_LATEX_CACHE` replaces it (the tests use that).
 */
export const cacheRoot = (env = process.env, platform = process.platform, home = os.homedir()) => {
  if (env.MARKTEXT_LATEX_CACHE) return env.MARKTEXT_LATEX_CACHE
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'marktext', 'latex')
  if (platform === 'win32') {
    return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'marktext', 'Cache', 'latex')
  }
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'marktext', 'latex')
}

/**
 * The build folder of a root document: its name, so a person can find it,
 * and a hash of its full path, so two `main.tex` do not share one.
 */
export const buildDirFor = (rootPath, root = cacheRoot()) => {
  const absolute = path.resolve(rootPath)
  const name = path.basename(absolute, path.extname(absolute)).replace(/[^A-Za-z0-9._-]+/g, '_') || 'document'
  const hash = crypto.createHash('sha1').update(absolute).digest('hex').slice(0, 12)
  return path.join(root, `${name}-${hash}`)
}

/** Make the build folder of `rootPath` if needed and mark it as used now. */
export const useBuildDir = async (rootPath, root = cacheRoot()) => {
  const dir = buildDirFor(rootPath, root)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, SOURCE_FILE), `${path.resolve(rootPath)}\n`)
  await fs.writeFile(path.join(dir, STAMP_FILE), '')
  return dir
}

/** The root document a build folder belongs to, or null for a folder that is not one. */
export const rootOfBuildDir = async (dir) => {
  try {
    return (await fs.readFile(path.join(dir, SOURCE_FILE), 'utf8')).trim() || null
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
}

/**
 * Remove the build folders not used for `maxAgeDays`.
 *
 * Only folders that carry this module's stamp are touched, so pointing the
 * cache at a folder with other things in it removes none of them.
 *
 * @returns {Promise<string[]>} The folders removed.
 */
export const pruneBuildDirs = async (root = cacheRoot(), maxAgeDays = MAX_AGE_DAYS, now = Date.now()) => {
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const removed = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    let stamp
    try {
      stamp = await fs.stat(path.join(dir, STAMP_FILE))
    } catch (error) {
      if (error.code === 'ENOENT') continue // not one of ours
      throw error
    }
    const tooOld = (stat) => now - stat.mtimeMs > maxAgeDays * 24 * 60 * 60 * 1000
    // Looked at again just before removing: a build that began a moment ago
    // has stamped the folder afresh.
    if (tooOld(stamp) && tooOld(await fs.stat(path.join(dir, STAMP_FILE)))) {
      await fs.rm(dir, { recursive: true, force: true })
      removed.push(dir)
    }
  }
  return removed
}
