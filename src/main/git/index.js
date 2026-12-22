// The committed versions of a document, for the comparison beside the editor.
// Only reads: nothing here changes a repository.
//
//   'mt::git-history' { pathname }        (invoke) → { commits: [{ hash, date, subject, file }] },
//                                           newest first, each one that touched the document, or
//                                           { commits: [], reason }: 'no-git', 'no-repository', 'not-committed'
//   'mt::git-text' { pathname, commit }   (invoke) → the document's text in that commit (one of the
//                                           above), decoded as the editor decodes a file

import path from 'path'
import { execFile } from 'child_process'
import { ipcMain } from 'electron'
import { decodeDocument } from '../filesystem/markdown'

const MOST_COMMITS = 300
const MAX_BYTES = 64 * 1024 * 1024

const git = (cwd, args) =>
  new Promise((resolve, reject) => {
    // Nothing a repository's own settings name is run (fsmonitor), no lock is
    // taken from a git command running at the same time.
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args],
      { cwd, encoding: 'buffer', maxBuffer: MAX_BYTES, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  })

/** See 'mt::git-history' above. A renamed document is followed to its earlier names. */
export const historyOf = async (pathname) => {
  const cwd = path.dirname(pathname)
  try {
    await git(cwd, ['rev-parse', '--show-toplevel'])
  } catch (error) {
    return { commits: [], reason: error.code === 'ENOENT' ? 'no-git' : 'no-repository' }
  }
  let output
  try {
    output = await git(cwd, [
      'log', '--follow', '--name-only', '-z', `--max-count=${MOST_COMMITS}`, '--diff-filter=d',
      '--format=%x01%H%x02%cI%x02%s%x02', '--', path.basename(pathname)
    ])
  } catch {
    return { commits: [], reason: 'not-committed' } // no commit at all yet
  }
  const commits = output
    .toString('utf8')
    .split('\x01')
    .slice(1)
    .map((entry) => {
      const [hash, date, subject, names] = entry.split('\x02')
      return { hash, date, subject, file: names.replace(/^[\0\n]+/, '').split('\0')[0] }
    })
    .filter(({ file }) => file)
  return commits.length ? { commits } : { commits, reason: 'not-committed' }
}

/** See 'mt::git-text' above. */
export const textIn = async (pathname, { hash, file }) => {
  if (!/^[0-9a-f]{40,64}$/.test(hash)) throw new Error(`Not a commit: ${hash}`)
  const bytes = await git(path.dirname(pathname), ['cat-file', 'blob', `${hash}:${file}`])
  return decodeDocument(bytes, pathname, 'lf').markdown
}

/** Called once, when the app is ready. */
export const setupGit = () => {
  ipcMain.handle('mt::git-history', (_event, { pathname }) => historyOf(pathname))
  ipcMain.handle('mt::git-text', (_event, { pathname, commit }) => textIn(pathname, commit))
}
