// Which file to compile for a given `.tex`, and with which engine.
//
// The root document is, in order:
//   1. what a `% !TEX root = ../main.tex` comment in the file's first lines names;
//   2. the file itself, if it has a \documentclass;
//   3. a `.tex` with a \documentclass in the file's folder or one of the two
//      above it that \input's, \include's or \subfile's the file.
// If none of these gives one, there is no root and nothing is compiled.

import fs from 'fs/promises'
import path from 'path'

// Magic comments are read from the top of the file only, as other editors do.
const MAGIC_LINES = 20
// How many folders above the file are searched for a root that includes it.
const PARENT_LEVELS = 2

const ENGINES = {
  pdflatex: '-pdf',
  latex: '-pdf',
  xelatex: '-pdfxe',
  lualatex: '-pdflua'
}

const magic = (text, name) => {
  const head = text.split('\n', MAGIC_LINES)
  const pattern = new RegExp(`^%\\s*!\\s*TEX\\s+(?:TS-)?${name}\\s*=\\s*(.+?)\\s*$`, 'i')
  for (const line of head) {
    const match = pattern.exec(line)
    if (match) return match[1]
  }
  return null
}

// The text without comments: from an unescaped % to the end of its line.
const withoutComments = (text) => text.replace(/(^|[^\\])%.*$/gm, '$1')

export const hasDocumentClass = (text) => /\\documentclass\s*[[{]/.test(withoutComments(text))

/** The files a document pulls in with \input, \include or \subfile, as written. */
export const includedFiles = (text) => {
  const names = []
  const pattern = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g
  const source = withoutComments(text)
  let match
  while ((match = pattern.exec(source))) names.push(match[1].trim())
  return names
}

// macOS and Windows file systems do not tell `Sections/Intro.tex` from
// `sections/intro.tex`, and TeX finds either.
const CASELESS = process.platform === 'darwin' || process.platform === 'win32'
const sameFile = (a, b) => {
  const [one, other] = [path.resolve(a), path.resolve(b)]
  return CASELESS ? one.toLowerCase() === other.toLowerCase() : one === other
}

const includes = (rootPath, rootText, texPath) => {
  const dir = path.dirname(rootPath)
  return includedFiles(rootText).some((name) => {
    const target = path.resolve(dir, name)
    return sameFile(target, texPath) || sameFile(`${target}.tex`, texPath)
  })
}

/**
 * The root document of `texPath`, or null when there is none.
 *
 * @param {string} texPath
 * @param {object} [io] `readFile(path)` and `listTex(dir)`, replaceable in tests.
 * @returns {Promise<string|null>} An absolute path.
 */
export const findRoot = async (texPath, io = diskIo) => {
  const file = path.resolve(texPath)
  const text = await io.readFile(file)

  const named = magic(text, 'root')
  if (named) return path.resolve(path.dirname(file), named)
  if (hasDocumentClass(text)) return file

  let dir = path.dirname(file)
  for (let level = 0; level <= PARENT_LEVELS; level++) {
    for (const candidate of await io.listTex(dir)) {
      if (sameFile(candidate, file)) continue
      const candidateText = await io.readFile(candidate)
      if (hasDocumentClass(candidateText) && includes(candidate, candidateText, file)) return candidate
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * The latexmk option that picks the engine for a root document.
 *
 * A `% !TEX program = xelatex` comment decides. Without one, a latexmkrc in
 * the document's folder is left to decide (no option), and without that the
 * engine is pdflatex.
 *
 * @returns {Promise<string|null>} The option, or null for "let latexmkrc decide".
 * @throws If the comment names an engine this does not know.
 */
export const engineOption = async (rootPath, io = diskIo) => {
  const named = magic(await io.readFile(rootPath), 'program')
  if (named) {
    const option = ENGINES[named.toLowerCase()]
    if (!option) throw new Error(`Unknown TeX program "${named}" in ${rootPath}`)
    return option
  }
  const dir = path.dirname(rootPath)
  if ((await io.exists(path.join(dir, 'latexmkrc'))) || (await io.exists(path.join(dir, '.latexmkrc')))) {
    return null
  }
  return ENGINES.pdflatex
}

/** Reading from the disk: what `findRoot` and `engineOption` do unless told otherwise. */
export const diskIo = {
  readFile: (file) => fs.readFile(file, 'utf8'),
  listTex: async (dir) => {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.tex'))
      .map((entry) => path.join(dir, entry.name))
      .sort()
  },
  exists: (file) => fs.access(file).then(() => true, () => false)
}
