// The text a build compiles.
//
// A build compiles what the editor holds, saved or not, and writes nothing
// to the document's own files. The root document, and every open file of the
// document with unsaved changes, are written to `source/` in the build
// folder, laid out as in the document's folder. latexmk still runs in the
// document's folder and is given the copy of the root; TEXINPUTS names
// `source/` first, so \input{sections/intro} reads the copy when there is
// one and the file on disk when there is not. Figures, the class and
// everything else are read from the document's folder as always.
//
// Read from disk until saved, because the copy cannot stand in for them:
//   - a `.bib` (latexmk points BibTeX at the document's folder first);
//   - a file \input by a path that starts with `./` or `../` (TeX does not
//     search for those);
//   - a file outside the root document's folder.

import fs from 'fs/promises'
import path from 'path'
import { encodeDocument } from '../filesystem/markdown'

export const SOURCE_DIR = 'source'

const inside = (dir, file) => {
  const relative = path.relative(dir, file)
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : null
}

/** Where the copy of a file of the document goes, or null for a file the copy does not cover. */
export const copyPathOf = (file, root, buildDir) => {
  const relative = inside(path.dirname(root), path.resolve(file))
  if (!relative || /\.bib$/i.test(relative)) return null
  return path.join(buildDir, SOURCE_DIR, relative)
}

/** The document's own file that a path in the copy stands for. Any other path is returned as it is. */
export const realPathOf = (file, root, buildDir) => {
  const relative = inside(path.join(buildDir, SOURCE_DIR), path.resolve(file))
  return relative ? path.join(path.dirname(root), relative) : file
}

const readOrNull = (file) =>
  fs.readFile(file).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })

const filesUnder = async (dir) => {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
}

/**
 * Make `source/` hold the root document and the unsaved files that differ
 * from what is on disk, and nothing else. A file already there with the same
 * bytes is not written again.
 *
 * @param {object} args
 * @param {string} args.root The root document.
 * @param {string} args.buildDir
 * @param {Array<{pathname: string, text: string, options: object}>} args.unsaved
 *   Open files with unsaved changes: the editor's text and the options a save
 *   would write it with (encoding, line endings).
 * @returns {Promise<{dir: string, root: string, saved: boolean, regrouped: boolean}>}
 *   The folder; the copy of the root to compile; whether the copy says the
 *   same as the files on disk (so that the PDF is the saved document's); and
 *   whether a file joined or left the copy. latexmk has to be told of that:
 *   it looks for changes in the files the last run read, and TeX will now
 *   read another file in place of one of them (the copy in place of the file
 *   on disk, or the other way round).
 */
export const writeSourceCopy = async ({ root, buildDir, unsaved = [] }) => {
  const dir = path.join(buildDir, SOURCE_DIR)
  const rootCopy = copyPathOf(root, root, buildDir)
  const wanted = new Map() // path in the copy → bytes
  let saved = true

  for (const { pathname, text, options } of unsaved) {
    const target = copyPathOf(pathname, root, buildDir)
    if (!target) continue
    const bytes = encodeDocument(text, options)
    const onDisk = await readOrNull(pathname)
    if (onDisk && onDisk.equals(bytes)) continue
    wanted.set(target, bytes)
    saved = false
  }
  if (!wanted.has(rootCopy)) wanted.set(rootCopy, await fs.readFile(root))

  let regrouped = false
  for (const file of await filesUnder(dir)) {
    if (wanted.has(file)) continue
    await fs.rm(file)
    regrouped = true
  }
  for (const [file, bytes] of wanted) {
    const there = await readOrNull(file)
    if (there && there.equals(bytes)) continue
    if (!there) regrouped = true
    await fs.mkdir(path.dirname(file), { recursive: true })
    const before = there ? Math.floor((await fs.stat(file)).mtimeMs / 1000) : null
    await fs.writeFile(file, bytes)
    // An older latexmk (4.70, TeX Live 2021) takes a file for unchanged when
    // its size and its time in whole seconds are: one letter typed over
    // another within a second of the last build. So the second always moves.
    if (before !== null && there.length === bytes.length) {
      const now = Math.floor((await fs.stat(file)).mtimeMs / 1000)
      if (now === before) await fs.utimes(file, before + 1, before + 1)
    }
  }
  return { dir, root: rootCopy, saved, regrouped }
}
