// End-to-end harness: drives the real, built MarkText through Playwright's
// Electron support, so tests can type, click, hover and read back both the
// rendered editor and the markdown it produces.
//
// Every app instance gets its own throwaway workspace (a copy of
// `sample-notes/` plus `tests/e2e/fixtures/`) and its own user-data
// directory, so runs never touch the repository or your real settings.
// Both are deleted when the app closes (MT_E2E_KEEP=1 keeps them).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(HERE, '../..')
const TMP_ROOT = process.env.MT_E2E_TMP || path.join(os.tmpdir(), 'marktext-e2e')

/**
 * The modifier of the app's shortcuts on this platform: the specs say `Control`,
 * and on macOS MarkText binds the same shortcuts to Command.
 */
export const SHORTCUT_MODIFIER = process.platform === 'darwin' ? 'meta' : 'control'

const loadPlaywright = () => {
  const require = createRequire(import.meta.url)
  const candidates = ['playwright-core', 'playwright']
  const extraRoots = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)
  for (const name of candidates) {
    try {
      return require(name)
    } catch {
      /* try the next one */
    }
    for (const root of extraRoots) {
      try {
        return createRequire(path.join(root, 'x.js'))(name)
      } catch {
        /* try the next one */
      }
    }
  }
  throw new Error(
    'Playwright is not installed. Run `npm install` (playwright-core is a devDependency).'
  )
}

const electronBinary = () => {
  const require = createRequire(path.join(REPO, 'package.json'))
  return require('electron')
}

const mkTmp = (prefix) => {
  fs.mkdirSync(TMP_ROOT, { recursive: true })
  return fs.mkdtempSync(path.join(TMP_ROOT, prefix))
}

/** A fresh copy of the sample notes and the e2e fixtures. */
export const makeWorkspace = (extraFiles = {}) => {
  const ws = path.join(mkTmp('ws-'), 'notes')
  fs.cpSync(path.join(REPO, 'sample-notes'), ws, { recursive: true })
  fs.cpSync(path.join(HERE, 'fixtures'), ws, { recursive: true })
  for (const [name, content] of Object.entries(extraFiles)) {
    const target = path.join(ws, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
  return ws
}

/**
 * Wait until the page has been still for `quiet` ms: no DOM mutation or scroll anywhere and no
 * change to the current tab's markdown. The editor reports edits synchronously or after
 * a debounce of at most 50 ms, so 80 ms of quiet means its work is done. This replaces
 * fixed sleeps; it cannot see a timer that has not fired yet and changed nothing so far
 * (a float shown after a hover delay), so wait for such things by their selector.
 */
export const settle = (win, quiet = 80) =>
  win.evaluate(async (quietMs) => {
    if (!window.__mtLastMutation) {
      window.__mtLastMutation = performance.now()
      const touch = () => {
        window.__mtLastMutation = performance.now()
      }
      new MutationObserver(touch).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true
      })
      // Scrolling (a smooth scroll to the caret, say) moves things without changing the DOM.
      window.addEventListener('scroll', touch, true)
    }
    const markdown = () => {
      const pinia = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia
      return pinia?._s.get('editor')?.currentFile?.markdown
    }
    let last = markdown()
    let stableSince = performance.now()
    const deadline = performance.now() + 5000
    while (performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15))
      const now = performance.now()
      const current = markdown()
      if (current !== last) {
        last = current
        stableSince = now
      }
      if (now - stableSince >= quietMs && now - window.__mtLastMutation >= quietMs) return
    }
  }, quiet)

/** Poll `check` until it returns something truthy, and return that; fail after `timeout` ms. */
// The app's own log (electron-log), where an error of the main process is written.
const readMainLog = (userData) => {
  const logs = path.join(userData, 'logs')
  if (!fs.existsSync(logs)) return '(no log)'
  return fs
    .readdirSync(logs, { recursive: true })
    .filter((name) => name.endsWith('.log'))
    .map((name) => fs.readFileSync(path.join(logs, name), 'utf8'))
    .join('\n')
}

export const until = async (check, message, timeout = 15000) => {
  const start = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const NOISE = /dbus|viz_main_impl|use-openssl-ca|ERR_FILE_NOT_FOUND|Autofill\.|gpu_process_host/

/**
 * Start MarkText.
 *
 * @param {object} [options]
 * @param {string[]} [options.open] Files (relative to the workspace) to open as tabs.
 * @param {boolean} [options.project=true] Open the workspace folder as the project.
 * @param {object} [options.files] Extra `{ relativePath: content }` files for the workspace.
 * @param {object} [options.preferences] Overrides written to preferences.json before launch.
 * @param {{width: number, height: number}} [options.size]
 */
export const startApp = async ({
  open = [],
  project = true,
  files = {},
  preferences = null,
  size = { width: 1300, height: 850 }
} = {}) => {
  const { _electron: electron } = loadPlaywright()
  const workspace = makeWorkspace(files)
  const userData = mkTmp('ud-')
  if (preferences) {
    fs.writeFileSync(path.join(userData, 'preferences.json'), JSON.stringify(preferences))
  }

  const app = await electron.launch({
    executablePath: electronBinary(),
    args: [
      REPO,
      '--no-sandbox',
      // Several app windows run side by side and cover each other; a covered window
      // must not have its timers and animation frames throttled.
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      // MT_E2E_HEADLESS=1: no windows on the screen (Linux; Chromium's headless
      // display). The page still lays out, paints and takes input.
      ...(process.env.MT_E2E_HEADLESS === '1' ? ['--ozone-platform=headless'] : []),
      '--user-data-dir',
      userData,
      ...(project ? [workspace] : []),
      ...open.map((file) => path.join(workspace, file))
    ],
    cwd: REPO,
    // Playwright emulates the light scheme unless told not to.
    colorScheme: null,
    // MARKTEXT_ERROR_INTERACTION: an unexpected error is logged (and fails the
    // spec's "no renderer errors" test) instead of opening a dialog that
    // blocks the run until someone clicks it away.
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      MARKTEXT_ERROR_INTERACTION: '1',
      // LaTeX builds go to a throwaway cache, never the real one of whoever
      // runs the tests. A spec that needs to see the cache sets its own.
      MARKTEXT_LATEX_CACHE: process.env.MARKTEXT_LATEX_CACHE || path.join(userData, 'latex-cache')
    }
  })

  const logs = []
  const record = (line) => {
    if (!NOISE.test(line)) logs.push(line)
  }
  app
    .process()
    .stderr.on('data', (chunk) => String(chunk).split('\n').filter(Boolean).forEach(record))
  app
    .process()
    .stdout.on('data', (chunk) => String(chunk).split('\n').filter(Boolean).forEach(record))

  // Nothing a test does may open the browser or another program of whoever is
  // at the machine: not from the main process, nor from a window, which has a
  // `shell` of its own. What was asked for is kept in `mtOutside`.
  await app.evaluate(({ shell }) => {
    globalThis.mtOutside = []
    shell.openExternal = async (url) => void globalThis.mtOutside.push(url)
    shell.openPath = async (target) => {
      globalThis.mtOutside.push(target)
      return ''
    }
    shell.showItemInFolder = (target) => void globalThis.mtOutside.push(target)
  })
  const keepInside = (page) =>
    page
      .evaluate(() => {
        if (!window.electron) return
        window.mtOutside = []
        const note = (target) => void window.mtOutside.push(target)
        window.electron.shell = Object.assign(Object.create(window.electron.shell), {
          openExternal: async (url) => note(url),
          openPath: async (target) => note(target) || '',
          showItemInFolder: note
        })
      })
      .catch(() => {}) // a window that closed at once
  app.on('window', keepInside)

  // A failed start must not leave the app running: the spec's `after` has nothing to close.
  let win
  try {
    win = await app.firstWindow()
    await keepInside(win)
    win.on('console', (message) => record(`[console.${message.type()}] ${message.text()}`))
    win.on('pageerror', (error) => record(`[pageerror] ${error.message}\n${error.stack}`))
    await win.waitForSelector('.editor-container', { timeout: 30000 })
    // The screen may not fit the size asked for; the window gets what fits.
    const [width, height] = await app.evaluate(({ BrowserWindow }, wanted) => {
      const [browserWindow] = BrowserWindow.getAllWindows()
      browserWindow.setContentSize(wanted.width, wanted.height)
      browserWindow.webContents.setBackgroundThrottling(false)
      return browserWindow.getContentSize()
    }, size)
    // The resize reaches the page a moment later, and changes no DOM that `settle` could see.
    await win.waitForFunction(
      ([w, h]) => window.innerWidth === w && window.innerHeight === h,
      [width, height]
    )
    if (open.length) {
      await win.waitForSelector('.text-editor .cm-content', { timeout: 30000 })
    }
    await keepInside(win) // the page it has now, if it was still loading before
    await settle(win, 150)
  } catch (error) {
    await app.close().catch(() => {})
    throw error
  }

  /** Run `fn(store, arg)` in the page against a Pinia store ('editor', 'project', 'layout', …). */
  const store = (name, fn, arg) =>
    win.evaluate(
      ([storeName, source, value]) => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
        // eslint-disable-next-line no-new-func
        return new Function('s', 'arg', `return (${source})(s, arg)`)(
          pinia._s.get(storeName),
          value
        )
      },
      [name, fn.toString(), arg]
    )

  const shotDir = process.env.MT_E2E_SHOTS
  let shotCount = 0

  const api = {
    app,
    win,
    workspace,
    userData,
    logs,
    store,

    /** Wait until the page has stopped changing (see `settle`). */
    settle: (quiet) => settle(win, quiet),

    /** Markdown of the current tab, as the store holds it (what a save would write). */
    markdown: async () => {
      await settle(win)
      return store('editor', (s) => (s.currentFile ? s.currentFile.markdown : null))
    },

    /** Errors the renderer or main process reported so far. */
    errors: () =>
      logs.filter((line) =>
        /\[pageerror\]|\[console\.error\]|TypeError|ReferenceError|Unhandled/.test(line)
      ),

    /** Screenshot into $MT_E2E_SHOTS (no-op when unset). Returns the path. */
    shot: async (name) => {
      if (!shotDir) return null
      fs.mkdirSync(shotDir, { recursive: true })
      const file = path.join(shotDir, `${String(++shotCount).padStart(2, '0')}-${name}.png`)
      await win.screenshot({ path: file })
      return file
    },

    /** The editor's text: one `.cm-line` per line of the document that is on screen. */
    editor: () => win.locator('.text-editor .cm-content'),

    /**
     * Run `fn(view, arg)` in the page against the editor's CodeMirror view.
     * `fn` is sent as source, so it can use nothing from this file.
     */
    view: (fn, arg) =>
      win.evaluate(
        ([source, value]) => {
          const view = document.querySelector('.text-editor .cm-content').cmTile.root.view
          // eslint-disable-next-line no-new-func
          return new Function('view', 'arg', `return (${source})(view, arg)`)(view, value)
        },
        [fn.toString(), arg]
      ),

    /** Put the caret at the end of the first line that contains `text`, and focus the editor. */
    caretAtEndOf: (text) =>
      api.view((view, text) => {
        const at = view.state.doc.toString().indexOf(text)
        if (at < 0) throw new Error(`No line contains "${text}"`)
        view.dispatch({ selection: { anchor: view.state.doc.lineAt(at).to }, scrollIntoView: true })
        view.focus()
      }, text),

    /** Put the caret just after the first occurrence of `text`, and focus the editor. */
    caretAfter: (text) =>
      api.view((view, text) => {
        const at = view.state.doc.toString().indexOf(text)
        if (at < 0) throw new Error(`The document does not contain "${text}"`)
        view.dispatch({ selection: { anchor: at + text.length }, scrollIntoView: true })
        view.focus()
      }, text),

    /** Select the first occurrence of `text`, and focus the editor. */
    select: (text) =>
      api.view((view, text) => {
        const at = view.state.doc.toString().indexOf(text)
        if (at < 0) throw new Error(`The document does not contain "${text}"`)
        view.dispatch({ selection: { anchor: at, head: at + text.length }, scrollIntoView: true })
        view.focus()
      }, text),

    /** Replace the whole document, as one edit of the user's, leaving the caret at its end. */
    setDocument: (text) =>
      api.view((view, text) => {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: text.length },
          userEvent: 'input'
        })
        view.focus()
      }, text),

    /**
     * How far below the top of the editor's visible area the heading named
     * `text` is, in pixels, or null when the document has no such heading.
     * (A heading far from the screen has no element to measure: the editor
     * draws only the lines near what is shown.)
     */
    headingOffset: (text) =>
      api.view((view, text) => {
        const { doc } = view.state
        for (let number = 1; number <= doc.lines; number++) {
          const line = doc.line(number)
          const heading = /^ {0,3}#{1,6}\s+(.*?)\s*$/.exec(line.text)
          if (!heading || heading[1] !== text) continue
          return view.lineBlockAt(line.from).top + view.documentTop - view.scrollDOM.getBoundingClientRect().top
        }
        return null
      }, text),

    /** The text of the heading the caret is in, or null. */
    caretHeading: () =>
      api.view((view) => {
        const heading = /^ {0,3}#{1,6}\s+(.*?)\s*$/.exec(view.state.doc.lineAt(view.state.selection.main.head).text)
        return heading ? heading[1] : null
      }),

    type: (text, options) => win.keyboard.type(text, options),
    press: (key) => win.keyboard.press(key),

    readFile: (relative) => fs.readFileSync(path.join(workspace, relative), 'utf8'),

    close: async () => {
      // Exit at once, so no "save changes?" dialog can block it. An error dialog of the
      // main process still can: then kill the app, and fail rather than wait.
      const child = app.process()
      const exited = new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve(true)
        child.once('exit', () => resolve(true))
      })
      app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {})
      let timer
      const gone = await Promise.race([exited, new Promise((resolve) => (timer = setTimeout(resolve, 10000, false)))])
      clearTimeout(timer)
      if (!gone) child.kill('SIGKILL')
      // Playwright now and then waits for good for an app that has already exited.
      await Promise.race([app.close().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))])
      // Throwaway copies; left behind, every run adds to what Spotlight indexes.
      const mainLog = gone ? '' : readMainLog(userData)
      if (!process.env.MT_E2E_KEEP) {
        for (const dir of [path.dirname(workspace), userData]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
      if (!gone) throw new Error(`The app did not exit and was killed. Its main-process log:\n${mainLog}`)
    }
  }
  return api
}
