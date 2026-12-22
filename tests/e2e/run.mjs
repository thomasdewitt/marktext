#!/usr/bin/env node
// Runs the end-to-end specs: `npm run test:e2e [-- <spec name filter>]`.
// Builds the app first when `out/` is missing, and wraps the run in
// `xvfb-run` on a Linux machine with no display.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const run = (command, args) => spawnSync(command, args, { cwd: REPO, stdio: 'inherit' })

if (!fs.existsSync(path.join(REPO, 'out/main/index.js')) || process.env.MT_E2E_BUILD === '1') {
  const build = run('npm', ['run', 'build'])
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const filter = process.argv[2]
const specs = fs
  .readdirSync(path.join(HERE, 'specs'))
  .filter((name) => name.endsWith('.spec.mjs') && (!filter || name.includes(filter)))
  .map((name) => path.join('tests/e2e/specs', name))

if (!specs.length) {
  console.error(`No e2e spec matches "${filter}".`)
  process.exit(1)
}

// Each spec file drives its own Electron window, so files run side by side: one per two
// cores and per 2 GB of memory (4 on an 8 GB M1), or MT_E2E_JOBS. Larger files go first
// so a long one does not start last and leave the others idle.
const jobs =
  Number(process.env.MT_E2E_JOBS) ||
  Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2), Math.floor(os.totalmem() / 2 ** 31)))
specs.sort((a, b) => fs.statSync(path.join(REPO, b)).size - fs.statSync(path.join(REPO, a)).size)
const nodeArgs = [
  '--test',
  // Playwright can keep a socket to an app that has exited, and with it the spec's process.
  '--test-force-exit',
  `--test-concurrency=${jobs}`,
  '--test-timeout=180000',
  ...specs
]
const headless = process.platform === 'linux' && !process.env.DISPLAY
const result = headless
  ? run('xvfb-run', ['-a', '-s', '-screen 0 1440x900x24', process.execPath, ...nodeArgs])
  : run(process.execPath, nodeArgs)
process.exit(result.status ?? 1)
