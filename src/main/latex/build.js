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
//     away. A build of the saved text is always shown, errors and all,
//     except of a text only auto save put there: that is a pause, not a
//     decision.
//   - the one beside the `.tex`, written only after a run of the saved text
//     without errors: the PDF in the writing folder is always the last good
//     build of what is on disk.
//
// One file TeX itself would leave in the writing folder is taken away again:
// pdfTeX converts an EPS figure by writing `figure-eps-converted-to.pdf`
// beside it (its restricted shell escape allows that one program). The log
// names each one, and they are removed, except those that were in the
// folder before this app first built the document: those are the writer's.
//
// A run can be stopped: when the app quits, when it takes longer than
// TIMEOUT_MS, and when newer text is waiting and it has run for much longer
// than this document takes (half a macro that loops for ever must not hold
// up the build of the line that fixes it). Stopping takes TeX with it, not
// just latexmk.
//
// latexmk is run with -f so that an error does not stop it after the first
// pass: a missing figure should not also cost the bibliography.

import { spawn } from 'child_process'
import fs from 'fs/promises'
import path from 'path'
import { cacheRoot, useBuildDir } from './buildDir'
import { parseBibLog, parseLog } from './log'
import { diskIo, engineOption, findRoot } from './project'
import { putOnShow, shownPdfOf } from './shown'
import { realPathOf, writeSourceCopy } from './sourceCopy'

const TIMEOUT_MS = 10 * 60 * 1000
// With newer text waiting, a run is given this long, or three times what the
// document's last finished run took, whichever is longer.
const GIVE_WAY_AFTER_MS = 10 * 1000

// An app started from the macOS Dock does not get the shell's PATH, so TeX's
// usual homes are added to it.
const MAC_TEX_PATHS = ['/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin']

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

// Put a copy of `source` at `target` so that a reader of `target` never sees
// half a PDF: the copy is made under another name and renamed. The other
// name is in `scratch` (the build folder) when a rename from there works,
// and beside the target only when the two are on different disks.
const copyInPlace = async (source, target, scratch) => {
  const name = `.${path.basename(target)}.${process.pid}.tmp`
  for (const temp of [path.join(scratch, name), path.join(path.dirname(target), name)]) {
    try {
      await fs.copyFile(source, temp)
      await fs.rename(temp, target)
      return
    } catch (error) {
      await fs.rm(temp, { force: true })
      if (error.code !== 'EXDEV' || path.dirname(temp) === path.dirname(target)) throw error
    }
  }
}

// Stop a program and everything it started (latexmk's TeX run).
const killTree = (child) => {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => child.kill())
    return
  }
  try {
    // The child leads its own process group (see `spawn` below).
    process.kill(-child.pid, 'SIGKILL')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

// A file's text, or '' when there is no such file.
const readText = async (file) => {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return ''
  }
}

const CONVERTED = /-eps-converted-to\.pdf$/
// How much of a writing folder is looked through for converted figures.
const SCAN_LIMIT = 20000

// The converted EPS figures already in the writing folder: the writer's own
// (an Overleaf download or another editor's build has them). Null when the
// folder is too large to look through, and then none is ever removed.
const convertedFiguresIn = async (cwd) => {
  const found = new Set()
  const waiting = [cwd]
  let seen = 0
  while (waiting.length) {
    const dir = waiting.pop()
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue // a folder that cannot be read holds nothing TeX could have written
    }
    for (const entry of entries) {
      if (++seen > SCAN_LIMIT) return null
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') waiting.push(path.join(dir, entry.name))
      } else if (CONVERTED.test(entry.name)) {
        found.add(path.join(dir, entry.name))
      }
    }
  }
  return found
}

// The converted figures the log says this run wrote.
const convertedFiguresOf = (log, cwd) =>
  [...log.matchAll(/Output file: <([^>\n]+-eps-converted-to\.pdf)>/g)].map(([, written]) => path.resolve(cwd, written))

// The .aux files of the build folder that the log has an error in.
const staleAuxFiles = (errors, buildDir) => [
  ...new Set(
    errors
      .map((error) => error.file)
      .filter((file) => file && file.endsWith('.aux') && !path.relative(buildDir, file).startsWith('..'))
  )
]

// What latexmk said last, for when the log holds no error: the lines that
// say what went wrong (a missing program, a failed bibliography run).
const lastWords = (stderr) => {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const telling = lines.filter((line) => /fail|error|not found|no such|could not|cannot|missing/i.test(line))
  const pool = [...new Set(telling.length ? telling : lines)]
  // A program that is not there says the most, and an older latexmk (4.70)
  // follows it with three lines of summary, so it goes first.
  const isMissing = (line) => /not found|no such/i.test(line)
  const missing = pool.filter(isMissing).slice(-3)
  const others = pool.filter((line) => !isMissing(line))
  return [...missing, ...others.slice(others.length - (3 - missing.length))]
    .map((line) => (line.length > 200 ? `${line.slice(0, 200)}…` : line))
    .join(' ')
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
    // By root document: { running, queued, unsaved, automatic, asked, shownErrors, child, startedAt, lastMs }.
    // `running` and `queued` are promises, `unsaved` is what the next build
    // to start compiles (`automatic` as in `build`) and `asked` the number of the request that gave it,
    // `shownErrors` how many errors the build on show had (null until this
    // builder has shown one), `child` and `startedAt` the latexmk now running
    // and when it began, `lastMs` how long the last finished run took, `ownFigures` the
    // converted EPS figures that were in the writing folder before the first run.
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
   * @param {object} [options]
   * @param {boolean} [options.automatic] The text was saved by auto save.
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
   *   A run stopped to give way to newer text answers with that text's build.
   */
  async build(texPath, unsaved = [], { automatic = false } = {}) {
    const asked = ++this.requests
    const root = await findRoot(texPath, ioWith(unsaved))
    if (!root) throw fail('NO_ROOT', `No root document found for ${texPath}`)

    let state = this.states.get(root)
    if (!state) {
      state = { running: null, queued: null, unsaved: [], automatic: false, asked: 0, shownErrors: null, child: null, startedAt: 0, lastMs: 0, ownFigures: undefined }
      this.states.set(root, state)
    }
    // Finding the root reads files, so two requests made one after the other
    // can arrive here in either order. The later request's text is the one.
    if (asked > state.asked) {
      state.asked = asked
      state.unsaved = unsaved
      state.automatic = automatic
    }
    if (!state.running) return this.start(root, state)
    if (!state.queued) {
      this.giveWayLater(state)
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
    // A run stopped for newer text is answered by the build of that text.
    return state.running.catch((error) => (error.code === 'GAVE_WAY' && state.queued ? state.queued : Promise.reject(error)))
  }

  // Newer text is waiting for the run in progress. Once that run has had its
  // time, stop it.
  giveWayLater(state) {
    const { child } = state
    const allowed = Math.max(GIVE_WAY_AFTER_MS, 3 * state.lastMs)
    const timer = setTimeout(() => {
      if (state.child !== child || !child) return
      child.gaveWay = true
      killTree(child)
    }, Math.max(0, state.startedAt + allowed - Date.now()))
    if (timer.unref) timer.unref()
  }

  async run(root, state) {
    const started = Date.now()
    const { unsaved, automatic } = state
    const cwd = path.dirname(root)
    const name = path.basename(root, path.extname(root))
    const buildDir = await useBuildDir(root, this.cache)
    const engine = await engineOption(root, ioWith(unsaved))
    const source = await writeSourceCopy({ root, buildDir, unsaved })
    if (state.ownFigures === undefined) state.ownFigures = await convertedFiguresIn(cwd)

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
    const env = {
      ...this.env,
      // TeX Live's default openout_any=p refuses writes to an absolute path
      // outside TEXMFOUTPUT, and an older latexmk (TeX Live 2021, say) runs
      // bibtex on the absolute path of the build folder.
      TEXMFOUTPUT: buildDir,
      // kpathsea writes the fonts it could not make to missfont.log in the
      // folder TeX runs in, the writing folder, unless told another file.
      MISSFONT_LOG: path.join(buildDir, 'missfont.log'),
      // The copy first, then wherever TeX would have looked.
      TEXINPUTS: `${source.dir}${path.delimiter}${this.env.TEXINPUTS || ''}`
    }
    let { code: exitCode, stderr } = await this.spawn(args, cwd, env, state)
    // TeX writes file names as the bytes they have on disk, which is UTF-8.
    let log = await readText(path.join(buildDir, `${name}.log`))
    let { errors, warnings } = parseLog(log, cwd)
    // An error inside an .aux of the build folder comes from what an earlier
    // run wrote there, half a \label{ typed a moment ago, say. TeX reads the
    // .aux before it writes a new one, so every run would stop at it again:
    // it is removed, and the document built once more.
    const staleAux = staleAuxFiles(errors, buildDir)
    if (staleAux.length) {
      for (const file of staleAux) await fs.rm(file, { force: true })
      ;({ code: exitCode, stderr } = await this.spawn(args.includes('-g') ? args : ['-g', ...args], cwd, env, state))
      log = await readText(path.join(buildDir, `${name}.log`))
      ;({ errors, warnings } = parseLog(log, cwd))
    }
    state.lastMs = Date.now() - started

    // An error in the copy of a file is an error in the file.
    for (const error of errors) if (error.file) error.file = realPathOf(error.file, root, buildDir)
    if (state.ownFigures) {
      for (const file of convertedFiguresOf(log, cwd)) {
        if (!state.ownFigures.has(file)) await fs.rm(file, { force: true })
      }
    }
    // What BibTeX objected to. latexmk counts it as a failed build, but TeX
    // made a whole PDF, so it does not hold back the PDF beside the document.
    const inBibliography = parseBibLog(await readText(path.join(buildDir, `${name}.blg`)), cwd)
    if (exitCode !== 0 && !errors.length && !inBibliography.length) {
      // latexmk failed for a reason the log does not hold (a missing engine).
      const said = lastWords(stderr)
      errors.push({ file: null, line: null, message: `latexmk exited with code ${exitCode}${said ? `: ${said}` : ''}` })
    }

    const builtPdf = path.join(buildDir, `${name}.pdf`)
    const builtAt = await mtime(builtPdf)
    if (builtAt === null && !errors.length) {
      // A latexmkrc that asks for DVI or PostScript, say.
      errors.push({ file: null, line: null, message: 'The build made no PDF. Does the latexmkrc of this folder ask for one ($pdf_mode)?' })
    }
    const whole = errors.length === 0
    errors.push(...inBibliography)
    const ok = errors.length === 0

    const shownPdf = shownPdfOf(buildDir, name)
    let shownAt = await mtime(shownPdf)
    const show =
      builtAt !== null &&
      (shownAt === null || (source.saved && !automatic) || state.shownErrors === null || errors.length <= state.shownErrors)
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
    if (whole && source.saved && builtAt !== null) {
      const productAt = await mtime(product)
      if (productAt === null || productAt < builtAt) {
        await copyInPlace(builtPdf, product, buildDir)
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

  // Run latexmk. Answers with its exit code and the end of what it wrote to stderr.
  spawn(args, cwd, env, state) {
    return new Promise((resolve, reject) => {
      // Its own process group, so that stopping it stops the TeX it started.
      const child = spawn(this.latexmk, args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' })
      this.children.add(child)
      state.child = child
      state.startedAt = Date.now()
      let stderr = ''
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-4000)
      })
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child)
      }, TIMEOUT_MS)
      const done = () => {
        clearTimeout(timer)
        this.children.delete(child)
        if (state.child === child) state.child = null
      }
      child.on('error', (error) => {
        done()
        reject(
          error.code === 'ENOENT'
            ? fail('NO_LATEXMK', `Could not start ${this.latexmk}. It comes with TeX Live and MacTeX; BasicTeX needs "tlmgr install latexmk".`)
            : error
        )
      })
      child.on('close', (code) => {
        done()
        if (timedOut) reject(fail('TIMEOUT', `latexmk did not finish in ${TIMEOUT_MS / 60000} minutes`))
        else if (child.gaveWay) reject(fail('GAVE_WAY', 'Stopped for a build of newer text'))
        else if (child.disposed) reject(fail('STOPPED', 'Stopped: the app is quitting'))
        else resolve({ code, stderr })
      })
    })
  }

  /** Stop every running build (the app is quitting). */
  dispose() {
    for (const child of this.children) {
      child.disposed = true
      killTree(child)
    }
    this.children.clear()
  }
}
