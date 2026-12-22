// The files a LaTeX document is made from, and the watch on them: a chapter,
// a figure or a bibliography that another program changes makes a new PDF,
// open in a tab or not. (A file open in a tab reaches the build by way of the
// tab: the renderer leaves its changes out here, see store/documents/latex.js.)
//
//   main → renderer   'mt::latex-input-changed' { root, files }
//   renderer → main   'mt::latex-unwatch' root       no tab of the document is left
//
// latexmk writes down every file a build read, and those TeX looked for and
// did not find. The folders are watched rather than the files: a program that
// saves by putting a new file in the old one's place is seen the same way as
// one that writes into it, and so is a missing figure when it arrives.

import fs from 'fs'
import path from 'path'
import { realPathOf } from './sourceCopy'

// Changes within this time are one: a file is often written in several steps.
const QUIET_MS = 100

// TeX's own trees (texmf-dist, texmf-var, ~/texmf), which no document changes.
const TEX_TREE = /[\\/]\.?texmf[^\\/]*[\\/]/

/**
 * What a build read, from latexmk's record of it (`<name>.fdb_latexmk`): the
 * files, and those looked for in vain, which may lack their extension
 * (`figs/plot`). Without what the build itself makes, and TeX's own files.
 *
 * @returns {{ found: string[], missing: string[] }} Absolute paths.
 */
export const inputsFromRecord = (record, { root, buildDir }) => {
  const cwd = path.dirname(root)
  const generated = new Set()
  const read = new Map() // path → whether it was there
  for (const line of record.split('\n')) {
    // A file read:  "path" time size md5 "the rule that made it, if one did"
    const source = /^ {2}"(.+)" ([\d.]+) (-?\d+) \S+ "(.*)"$/.exec(line)
    if (source) {
      const [, name, , size, madeBy] = source
      const file = realPathOf(path.resolve(cwd, name), root, buildDir)
      if (madeBy) generated.add(file)
      else read.set(file, read.get(file) || Number(size) >= 0)
      continue
    }
    const made = /^ {2}"(.+)"$/.exec(line)
    if (made) generated.add(path.resolve(cwd, made[1]))
  }
  const files = [...read.keys()].filter(
    (file) => !generated.has(file) && !TEX_TREE.test(file) && !file.startsWith(buildDir + path.sep) && !/-eps-converted-to\.pdf$/.test(file)
  )
  return { found: files.filter((file) => read.get(file)), missing: files.filter((file) => !read.get(file)) }
}

/** The files of the last build of `root`, as `inputsFromRecord` gives them. */
export const inputsOf = async ({ root, buildDir }) => {
  const name = path.basename(root, path.extname(root))
  try {
    return inputsFromRecord(await fs.promises.readFile(path.join(buildDir, `${name}.fdb_latexmk`), 'utf8'), { root, buildDir })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return { found: [], missing: [] } // latexmk did not get as far as TeX
  }
}

// What tells one state of a file from another; null when it is not there.
const stateOf = async (file) => {
  const stat = await fs.promises.stat(file).catch(() => null)
  return stat && `${stat.ino} ${stat.size} ${stat.mtimeMs}`
}

const withoutExtension = (file) => file.slice(0, file.length - path.extname(file).length)

/** Watches the inputs of one document and calls `onChange(files)` when some of them changed. */
export class InputWatch {
  constructor(onChange) {
    this.onChange = onChange
    this.found = new Set()
    this.missing = new Set()
    this.dirs = new Map() // folder → its FSWatcher
    // The files as last seen. macOS also reports changes made shortly before
    // a watch began, so what an event says is checked against this.
    this.states = new Map()
    this.changed = new Set()
    this.timer = null
  }

  /**
   * Watch these files from now on. One that was not watched before may have
   * changed since the build that read it began, at `builtFrom` (ms).
   */
  async update({ found, missing }, builtFrom) {
    const fresh = found.filter((file) => !this.found.has(file))
    this.found = new Set(found)
    this.missing = new Set(missing)

    const wanted = new Set([...found, ...missing].map((file) => path.dirname(file)))
    for (const [dir, watcher] of this.dirs) {
      if (wanted.has(dir)) continue
      watcher.close()
      this.dirs.delete(dir)
    }
    for (const dir of wanted) if (!this.dirs.has(dir)) this.watchDir(dir)

    for (const file of fresh) {
      const stat = await fs.promises.stat(file).catch(() => null)
      if (stat && stat.mtimeMs > builtFrom) this.note(file)
      else if (!this.states.has(file)) this.states.set(file, await stateOf(file))
    }
  }

  watchDir(dir) {
    let watcher
    try {
      watcher = fs.watch(dir, (_event, name) => name && this.note(path.join(dir, name)))
    } catch {
      return // no such folder (a missing file's), or none left to watch with
    }
    watcher.on('error', () => {
      watcher.close()
      if (this.dirs.get(dir) === watcher) this.dirs.delete(dir)
    })
    this.dirs.set(dir, watcher)
  }

  note(file) {
    if (!this.found.has(file) && !this.missing.has(file) && !this.missing.has(withoutExtension(file))) return
    this.changed.add(file)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.tell(), QUIET_MS)
  }

  async tell() {
    const noted = [...this.changed]
    this.changed.clear()
    const files = []
    for (const file of noted) {
      const state = await stateOf(file)
      if (state === (this.states.get(file) ?? null)) continue
      this.states.set(file, state)
      files.push(file)
    }
    if (files.length && !this.closed) this.onChange(files)
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    for (const watcher of this.dirs.values()) watcher.close()
    this.dirs.clear()
  }
}

// By webContents id, then by root document: its InputWatch.
const watches = new Map()

export const stopWatchingInputs = (contents, root) => {
  const ofWindow = watches.get(contents.id)
  ofWindow?.get(root)?.close()
  ofWindow?.delete(root)
}

/** After a build of `root` asked for by `contents`: watch what it read. */
export const watchInputs = async (contents, { root, buildDir }, builtFrom) => {
  const inputs = await inputsOf({ root, buildDir })
  if (contents.isDestroyed()) return
  if (!watches.has(contents.id)) {
    const { id } = contents
    watches.set(id, new Map())
    contents.once('destroyed', () => {
      for (const watch of watches.get(id).values()) watch.close()
      watches.delete(id)
    })
  }
  const ofWindow = watches.get(contents.id)
  if (!ofWindow.has(root)) {
    ofWindow.set(
      root,
      new InputWatch((files) => {
        if (!contents.isDestroyed()) contents.send('mt::latex-input-changed', { root, files })
      })
    )
  }
  await ofWindow.get(root).update(inputs, builtFrom)
}
