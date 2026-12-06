// Runs the sync accuracy harness on real documents:
//
//   npm run test:sync-accuracy
//   MT_SYNC_DOCS=/path/a/main.tex,/path/b/paper.tex npm run test:sync-accuracy
//   MT_SYNC_SAMPLES=1000 MT_SYNC_SEED=7 MT_SYNC_MISSES=1 npm run test:sync-accuracy
//
// Each document's folder is copied to a scratch folder and compiled there by
// the app's build service (never in the writing folder). The copies and
// builds are kept in MT_SYNC_WORK (default: the system temp folder) so a
// second run does not compile again; delete the folder to start over.

import { describe, it } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { LatexBuilder } from '../../../src/main/latex/build'
import { gradeDocument, report } from './harness'
import { CONTEXT_WORDS } from '../../../src/renderer/src/components/pdfPreview/pageText'

const HOME = os.homedir()
const DEFAULT_DOCS = [
  `${HOME}/code-and-data/turbulon-model/paper/main.tex`,
  `${HOME}/code-and-data/les-multifractal/paper/main.tex`,
  `${HOME}/code-and-data/sonde-regrid/doc/regridding.tex`
]
const docs = (process.env.MT_SYNC_DOCS ? process.env.MT_SYNC_DOCS.split(',') : DEFAULT_DOCS).filter(Boolean)
const work = process.env.MT_SYNC_WORK || path.join(os.tmpdir(), 'mt-sync-accuracy')
const samples = Number(process.env.MT_SYNC_SAMPLES || 400)
const seed = Number(process.env.MT_SYNC_SEED || 1)
const reach = Number(process.env.MT_SYNC_REACH || CONTEXT_WORDS)
const hasTex = spawnSync('latexmk', ['-v']).status === 0

// Build files a writing folder may hold, left out of the copy.
const BUILD_FILE = /\.(aux|log|synctex\.gz|fdb_latexmk|fls|blg|out|toc|lof|lot|bcf|run\.xml|nav|snm)$/

const copyDocument = async (texPath) => {
  const from = path.dirname(texPath)
  const name = `${path.basename(path.dirname(from))}-${path.basename(from)}`
  const to = path.join(work, 'docs', name)
  try {
    await fs.access(to)
  } catch {
    const pdfName = path.basename(texPath, '.tex') + '.pdf'
    await fs.cp(from, to, {
      recursive: true,
      preserveTimestamps: true,
      filter: (src) => !BUILD_FILE.test(src) && path.basename(src) !== pdfName && !src.includes(`${path.sep}.git`)
    })
  }
  return path.join(to, path.basename(texPath))
}

describe.skipIf(!hasTex)('sync accuracy on real documents', () => {
  for (const doc of docs) {
    it(path.relative(HOME, doc), async () => {
      const copy = await copyDocument(doc)
      const builder = new LatexBuilder({ cache: path.join(work, 'cache') })
      const built = await builder.build(copy)
      if (!built.pdf) throw new Error(`No PDF from ${copy}: ${JSON.stringify(built.errors.slice(0, 3))}`)
      const graded = await gradeDocument({ pdf: built.pdf, root: path.dirname(copy), samples, seed, reach })
      console.log(report(path.relative(HOME, doc), graded, { misses: Boolean(process.env.MT_SYNC_MISSES) }))
    })
  }
})
