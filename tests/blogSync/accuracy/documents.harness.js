// Runs the blog sync accuracy harness on real notes:
//
//   npm run test:sync-accuracy
//   MT_BLOG_NOTES=/path/a.md,/path/b.md npm run test:sync-accuracy
//   MT_SYNC_SAMPLES=1000 MT_SYNC_SEED=7 MT_SYNC_MISSES=1 npm run test:sync-accuracy
//
// Each note is copied to MT_SYNC_WORK (default: the system temp folder) and
// read from there; nothing is written beside the note. Notes that are not on
// this machine are left out.

import { describe, it } from 'vitest'
import fs from 'fs/promises'
import { existsSync, readdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { gradeNote, addGrades, report } from './harness'

const HOME = os.homedir()
const blog = path.join(HOME, 'code-and-data/multifractal-simulations-blog')
const DEFAULT_NOTES = [
  ...(existsSync(blog) ? readdirSync(blog).filter((f) => f.endsWith('.md')).map((f) => path.join(blog, f)) : []),
  path.join(HOME, 'code-and-data/personal-website/thought-cloud/updates-to-thought-cloud/5-21-26 Updates to Thought Cloud.md')
]
const notes = (process.env.MT_BLOG_NOTES ? process.env.MT_BLOG_NOTES.split(',') : DEFAULT_NOTES).filter((f) => f && existsSync(f))
const work = path.join(process.env.MT_SYNC_WORK || path.join(os.tmpdir(), 'mt-sync-accuracy'), 'blog')
const samples = Number(process.env.MT_SYNC_SAMPLES || 300)
const seed = Number(process.env.MT_SYNC_SEED || 1)
const misses = Boolean(process.env.MT_SYNC_MISSES)

describe.skipIf(!notes.length)('blog sync accuracy on real notes', () => {
  for (const note of notes) {
    it(path.relative(HOME, note), async () => {
      await fs.mkdir(work, { recursive: true })
      const copy = path.join(work, path.basename(note))
      await fs.copyFile(note, copy)
      const grades = addGrades(null, gradeNote(await fs.readFile(copy, 'utf8'), { samples, seed, misses }))
      console.log(report(path.relative(HOME, note), grades).text)
      if (misses) for (const m of grades.missed) console.log(JSON.stringify(m))
    })
  }
})
