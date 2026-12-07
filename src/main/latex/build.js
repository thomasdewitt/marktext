// Compiles a LaTeX document with latexmk, keeping every build file out of the
// folder the document is written in.
//
// latexmk runs in the root document's folder (so \input and \includegraphics
// paths resolve as usual) with -outdir set to the document's build folder in
// the cache (see buildDir.js). The `.aux`, `.log`, `.bbl`, `.synctex.gz` and
// the rest stay there.
//
// What is compiled is the text the editor holds, saved or not (see
// sourceCopy.js), so the PDF can follow the writing without the document's
// files being touched. Three PDFs come of it:
//
//   - the build folder's own, rewritten by every run;
//   - the one on show (shown.js), which a preview draws. A build is put on
//     show unless it is of unsaved text and has more errors than the build
//     on show: half a command, typed a second ago, does not take the page
//     away. A build of the saved text is always shown, errors and all.
//   - the one beside the `.tex`, written only after a run of the saved text
//     without errors: the PDF in the writing folder is always the last good
//     build of what is on disk.
//
// latexmk is run with -f so that an error does not stop it after the first
// pass: a missing figure should not also cost the bibliography.

import { spawn } from 'child_process'
import fs from 'fs/promises'
import path from 'path'
import { cacheRoot, useBuildDir } from './buildDir'
import { parseLog } from './log'
import { diskIo, engineOption, findRoot } from './project'
import { putOnShow, shownPdfOf } from './shown'
import { realPathOf, writeSourceCopy } from './sourceCopy'

const TIMEOUT_MS = 10 * 60 * 1000

// An app started from the macOS Dock does not get the shell's PATH, so TeX's
// usual homes are added to it.
const MAC_TEX_PATHS = ['/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin']

// Reading files as the editor holds them: the unsaved text of an open file
// in place of what is on disk.
const ioWith = (unsaved) => ({
  ...diskIo,
  readFile: (file) => {
    const held = unsaved.find((entry) => path.resolve(entry.pathname) === path.resolve(file))
    return held ? Promise.resolve(held.text) : diskIo.readFile(file)
  }
})

const buildEnv = (env, platform) => {
  const result = {
    ...env,
    // One log line per message, so the log can be read line by line.
    max_print_line: '10000'
  }
  if (platform === 'darwin') {
    const parts = (env.PATH || '').split(path.delimiter).filter(Boolean)
    for (const dir of MAC_TEX_PATHS) if (!parts.includes(dir)) parts.push(dir)
    result.PATH = parts.join(path.delimiter)
  }
  return result
}

const fail = (code, message) => Object.assign(new Error(message), { code })

const mtime = (file) => fs.stat(file).then((stat) => stat.mtimeMs, () => null)

// Copy by way of a temporary file in the same folder, so a reader of
// `target` never sees half a PDF.
const copyInPlace = async (source, target) => {
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.tmp`)
  try {
    await fs.copyFile(source, temp)
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true })
    throw error
  }
}

export class LatexBuilder {
  /**
   * @param {object} [options]
   * @param {string} [options.cache] The folder of build folders.
   * @param {string} [options.latexmk] The latexmk program.
   */
  constructor({ cache = cacheRoot(), latexmk = 'latexmk', env = process.env, platform = process.platform } = {}) {
    this.cache = cache
    this.latexmk = latexmk
    this.env = buildEnv(env, platform)
    // By root document: { running, queued, unsaved, asked, shownErrors }.
    // `running` and `queued` are promises, `unsaved` is what the next build
    // to start compiles and `asked` the number of the request that gave it,
    // `shownErrors` how many errors the build on show had (null until this
    // builder has shown one).
    this.states = new Map()
    this.requests = 0
    this.children = new Set()
  }

  /**
   * Compile the document `texPath` belongs to.
   *
   * Builds of one document never overlap. Asked for while one is running, a
   * build waits for it and then runs once, however many asked meanwhile, on
   * the text the last of them gave.
   *
   * @param {string} texPath
   * @param {Array<{pathname: string, text: string, options: object}>} [unsaved]
   *   The open files with unsaved changes (see sourceCopy.js).
   * @returns {Promise<{
   *   ok: boolean,            no errors
   *   root: string,           the document compiled
   *   buildDir: string,
   *   saved: boolean,         the text compiled is what is on disk
   *   pdf: string|null,       the PDF on show, if there is one
   *   pdfChangedAt: number|null,   its modification time: unchanged means nothing to redraw
   *   shown: boolean,         this build is the one on show
   *   product: string,        the PDF beside the root document
   *   productUpdated: boolean,
   *   errors: Array, warnings: Array,   this build's, see log.js
   *   durationMs: number
   * }>}
   * @throws code 'NO_ROOT' when the file belongs to no document, 'NO_LATEXMK'
   *   when latexmk cannot be started, 'TIMEOUT' when a run takes too long.
   */
  async build(texPath, unsaved = []) {
    const asked = ++this.requests
    const root = await findRoot(texPath, ioWith(unsaved))
    if (!root) throw fail('NO_ROOT', `No root document found for ${texPath}`)

    let state = this.states.get(root)
    if (!state) this.states.set(root, (state = { running: null, queued: null, unsaved: [], asked: 0, shownErrors: null }))
    // Finding the root reads files, so two requests made one after the other
    // can arrive here in either order. The later request's text is the one.
    if (asked > state.asked) {
      state.asked = asked
      state.unsaved = unsaved
    }
    if (!state.running) return this.start(root, state)
    if (!state.queued) {
      state.queued = state.running
        .then(() => {}, () => {})
        .then(() => {
          state.queued = null
          return this.start(root, state)
        })
    }
    return state.queued
  }

  start(root, state) {
    state.running = this.run(root, state).finally(() => {
      state.running = null
    })
    return state.running
  }

  async run(root, state) {
    const started = Date.now()
    const { unsaved } = state
    const cwd = path.dirname(root)
    const name = path.basename(root, path.extname(root))
    const buildDir = await useBuildDir(root, this.cache)
    const engine = await engineOption(root, ioWith(unsaved))
    const source = await writeSourceCopy({ root, buildDir, unsaved })

    const args = [
      '-f',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      `-outdir=${buildDir}`,
      source.root
    ]
    if (engine) args.unshift(engine)
    // TeX will read a copy in place of a file on disk, or the other way
    // round. latexmk only knows the files the last run read, and would see
    // nothing to do, so it is told to run (-g).
    if (source.regrouped) args.unshift('-g')
    const exitCode = await this.spawn(args, cwd, {
      ...this.env,
      // The copy first, then wherever TeX would have looked.
      TEXINPUTS: `${source.dir}${path.delimiter}${this.env.TEXINPUTS || ''}`
    })

    let log = ''
    try {
      log = await fs.readFile(path.join(buildDir, `${name}.log`), 'latin1')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const { errors, warnings } = parseLog(log, cwd)
    // An error in the copy of a file is an error in the file.
    for (const error of errors) if (error.file) error.file = realPathOf(error.file, root, buildDir)
    if (exitCode !== 0 && !errors.length) {
      // latexmk failed for a reason the log does not hold (bibtex, a missing engine).
      errors.push({ file: null, line: null, message: `latexmk exited with code ${exitCode}` })
    }
    const ok = errors.length === 0

    const builtPdf = path.join(buildDir, `${name}.pdf`)
    const builtAt = await mtime(builtPdf)

    const shownPdf = shownPdfOf(buildDir, name)
    let shownAt = await mtime(shownPdf)
    const show =
      builtAt !== null &&
      (shownAt === null || source.saved || state.shownErrors === null || errors.length <= state.shownErrors)
    if (show) {
      // A run that found nothing to do leaves the PDF that is already on show.
      if (shownAt === null || shownAt < builtAt) {
        await putOnShow({ buildDir, name, root })
        shownAt = await mtime(shownPdf)
      }
      state.shownErrors = errors.length
    }

    const product = path.join(cwd, `${name}.pdf`)
    let productUpdated = false
    if (ok && source.saved && builtAt !== null) {
      const productAt = await mtime(product)
      if (productAt === null || productAt < builtAt) {
        await copyInPlace(builtPdf, product)
        productUpdated = true
      }
    }

    return {
      ok,
      root,
      buildDir,
      saved: source.saved,
      pdf: shownAt === null ? null : shownPdf,
      pdfChangedAt: shownAt,
      shown: show,
      product,
      productUpdated,
      errors,
      warnings,
      durationMs: Date.now() - started
    }
  }

  spawn(args, cwd, env) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.latexmk, args, { cwd, env, stdio: 'ignore' })
      this.children.add(child)
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(fail('TIMEOUT', `latexmk did not finish in ${TIMEOUT_MS / 60000} minutes`))
      }, TIMEOUT_MS)
      const done = () => {
        clearTimeout(timer)
        this.children.delete(child)
      }
      child.on('error', (error) => {
        done()
        reject(error.code === 'ENOENT' ? fail('NO_LATEXMK', `Could not start ${this.latexmk}: is TeX installed?`) : error)
      })
      child.on('close', (code) => {
        done()
        resolve(code)
      })
    })
  }

  /** Stop every running build (the app is quitting). */
  dispose() {
    for (const child of this.children) child.kill('SIGKILL')
    this.children.clear()
  }
}
