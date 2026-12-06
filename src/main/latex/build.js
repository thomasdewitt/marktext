// Compiles a LaTeX document with latexmk, keeping every build file out of the
// folder the document is written in.
//
// latexmk runs in the root document's folder (so \input and \includegraphics
// paths resolve as usual) with -outdir set to the document's build folder in
// the cache (see buildDir.js). The `.aux`, `.log`, `.bbl`, `.synctex.gz` and
// the rest stay there. The one file put beside the `.tex` is the PDF, and
// only after a run without errors: the PDF in the writing folder is always
// the last good build. A run with errors still leaves its PDF in the build
// folder, which is the one a preview shows.
//
// latexmk is run with -f so that an error does not stop it after the first
// pass: a missing figure should not also cost the bibliography.

import { spawn } from 'child_process'
import fs from 'fs/promises'
import path from 'path'
import { cacheRoot, useBuildDir } from './buildDir'
import { parseLog } from './log'
import { engineOption, findRoot } from './project'

const TIMEOUT_MS = 10 * 60 * 1000

// An app started from the macOS Dock does not get the shell's PATH, so TeX's
// usual homes are added to it.
const MAC_TEX_PATHS = ['/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin']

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
    // By root document: { running, queued } promises.
    this.states = new Map()
    this.children = new Set()
  }

  /**
   * Compile the document `texPath` belongs to.
   *
   * Builds of one document never overlap. Asked for while one is running, a
   * build waits for it and then runs once, however many asked meanwhile.
   *
   * @returns {Promise<{
   *   ok: boolean,            no errors
   *   root: string,           the document compiled
   *   buildDir: string,
   *   pdf: string|null,       the PDF in the build folder, if the run made one
   *   pdfChangedAt: number|null,   its modification time: unchanged means nothing to redraw
   *   product: string,        the PDF beside the root document
   *   productUpdated: boolean,
   *   errors: Array, warnings: Array,   see log.js
   *   durationMs: number
   * }>}
   * @throws code 'NO_ROOT' when the file belongs to no document, 'NO_LATEXMK'
   *   when latexmk cannot be started, 'TIMEOUT' when a run takes too long.
   */
  async build(texPath) {
    const root = await findRoot(texPath)
    if (!root) throw fail('NO_ROOT', `No root document found for ${texPath}`)

    let state = this.states.get(root)
    if (!state) this.states.set(root, (state = { running: null, queued: null }))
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
    state.running = this.run(root).finally(() => {
      state.running = null
    })
    return state.running
  }

  async run(root) {
    const started = Date.now()
    const cwd = path.dirname(root)
    const name = path.basename(root, path.extname(root))
    const buildDir = await useBuildDir(root, this.cache)
    const engine = await engineOption(root)

    const args = [
      '-f',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      `-outdir=${buildDir}`,
      path.basename(root)
    ]
    if (engine) args.unshift(engine)
    const exitCode = await this.spawn(args, cwd)

    let log = ''
    try {
      log = await fs.readFile(path.join(buildDir, `${name}.log`), 'latin1')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const { errors, warnings } = parseLog(log, cwd)
    if (exitCode !== 0 && !errors.length) {
      // latexmk failed for a reason the log does not hold (bibtex, a missing engine).
      errors.push({ file: null, line: null, message: `latexmk exited with code ${exitCode}` })
    }
    const ok = errors.length === 0

    const builtPdf = path.join(buildDir, `${name}.pdf`)
    const builtAt = await mtime(builtPdf)
    const product = path.join(cwd, `${name}.pdf`)
    let productUpdated = false
    if (ok && builtAt !== null) {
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
      pdf: builtAt === null ? null : builtPdf,
      pdfChangedAt: builtAt,
      product,
      productUpdated,
      errors,
      warnings,
      durationMs: Date.now() - started
    }
  }

  spawn(args, cwd) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.latexmk, args, { cwd, env: this.env, stdio: 'ignore' })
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
