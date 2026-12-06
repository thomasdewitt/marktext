// The build on show: the PDF a preview draws, with what sync needs to
// relate it to the source, kept apart from the build folder's working files.
//
//   main-3f9c2ab41d07/
//     main.pdf, main.synctex.gz, main.aux, ...   latexmk's own, rewritten by every run
//     source/                                    the text being compiled (sourceCopy.js)
//     shown/
//       main.pdf            the build on show
//       main.synctex.gz     its SyncTeX data, naming the document's own files
//       main.aux, main.bcf  which .bib files it used
//       source/             the text it was compiled from, where that is not what is on disk
//
// A preview never reads a file latexmk is in the middle of writing, and a
// build that is not put on show (see build.js) leaves the PDF, its SyncTeX
// data and its text in step with one another.

import fs from 'fs/promises'
import path from 'path'
import { promisify } from 'util'
import zlib from 'zlib'
import { rootOfBuildDir } from './buildDir'
import { SOURCE_DIR, copyPathOf, realPathOf } from './sourceCopy'

const gunzip = promisify(zlib.gunzip)
const gzip = promisify(zlib.gzip)

export const SHOWN_DIR = 'shown'

/** The PDF on show for a document, whether or not it exists yet. */
export const shownPdfOf = (buildDir, name) => path.join(buildDir, SHOWN_DIR, `${name}.pdf`)

// Write by way of a temporary file beside the target, so a reader of
// `target` never sees half a file.
const writeInPlace = async (target, write) => {
  const temp = `${target}.${process.pid}.tmp`
  try {
    await write(temp)
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true })
    throw error
  }
}

// On file systems that can (btrfs, APFS) the copy shares the original's
// blocks and takes no time; elsewhere it is an ordinary copy.
const copy = (source, target) => writeInPlace(target, (temp) => fs.copyFile(source, temp, fs.constants.COPYFILE_FICLONE))

const copyIfThere = async (source, target) => {
  try {
    await copy(source, target)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await fs.rm(target, { force: true })
  }
}

/**
 * SyncTeX data with the files of the source copy named as the document's own
 * files: TeX read `…/source/main.tex`, the writer's file is `main.tex` in
 * their folder.
 */
export const withRealInputs = (synctexText, root, buildDir) =>
  synctexText.replace(/^(Input:\d+:)(.*)$/gm, (_line, head, file) => head + realPathOf(path.normalize(file), root, buildDir))

/**
 * Put the build folder's current PDF on show.
 *
 * @param {object} args
 * @param {string} args.buildDir
 * @param {string} args.name The job name: the root document's name without `.tex`.
 * @param {string} args.root The root document.
 * @returns {Promise<string>} The PDF on show.
 */
export const putOnShow = async ({ buildDir, name, root }) => {
  const shown = path.join(buildDir, SHOWN_DIR)
  await fs.mkdir(shown, { recursive: true })
  const built = (extension) => path.join(buildDir, `${name}.${extension}`)
  const onShow = (extension) => path.join(shown, `${name}.${extension}`)

  try {
    const text = (await gunzip(await fs.readFile(built('synctex.gz')))).toString('utf8')
    const renamed = await gzip(withRealInputs(text, root, buildDir), { level: 1 })
    await writeInPlace(onShow('synctex.gz'), (temp) => fs.writeFile(temp, renamed))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await fs.rm(onShow('synctex.gz'), { force: true })
  }
  await copyIfThere(built('aux'), onShow('aux'))
  await copyIfThere(built('bcf'), onShow('bcf'))

  await fs.rm(path.join(shown, SOURCE_DIR), { recursive: true, force: true })
  await fs.cp(path.join(buildDir, SOURCE_DIR), path.join(shown, SOURCE_DIR), { recursive: true })

  // The PDF last: once it is there, everything that goes with it is too.
  await copy(built('pdf'), onShow('pdf'))
  return onShow('pdf')
}

/**
 * The text of a source file as the build on show compiled it: its lines are
 * the ones SyncTeX's answers count in. That is the file on disk unless the
 * build was made from unsaved text.
 *
 * @param {string} pdfPath The PDF on show.
 * @param {string} file A source file of the document.
 * @returns {Promise<string|null>} null when the file cannot be read.
 */
export const builtTextOf = async (pdfPath, file) => {
  const shown = path.dirname(pdfPath)
  const root = await rootOfBuildDir(path.dirname(shown))
  // The build folder's `source/` and the one on show are laid out alike.
  const copied = root && copyPathOf(file, root, shown)
  for (const candidate of copied ? [copied, file] : [file]) {
    try {
      // Line endings as the editor has them.
      return (await fs.readFile(candidate, 'utf8')).replace(/\r\n?/g, '\n')
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    }
  }
  return null
}
