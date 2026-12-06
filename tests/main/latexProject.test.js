import { describe, expect, it } from 'vitest'
import path from 'path'
import { engineOption, findRoot, hasDocumentClass, includedFiles } from '../../src/main/latex/project'

// A folder tree held in memory: { '/abs/path.tex': 'text' }.
const memoryIo = (files) => ({
  readFile: async (file) => {
    if (!(file in files)) throw Object.assign(new Error(`ENOENT ${file}`), { code: 'ENOENT' })
    return files[file]
  },
  listTex: async (dir) =>
    Object.keys(files)
      .filter((file) => path.dirname(file) === dir && file.endsWith('.tex'))
      .sort(),
  exists: async (file) => file in files
})

const ROOT = '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n'

describe('hasDocumentClass', () => {
  it('ignores one in a comment', () => {
    expect(hasDocumentClass('\\documentclass[12pt]{article}')).toBe(true)
    expect(hasDocumentClass('% \\documentclass{article}\nText')).toBe(false)
    expect(hasDocumentClass('50\\% of \\documentclass{x}')).toBe(true)
  })
})

describe('includedFiles', () => {
  it('lists \\input, \\include and \\subfile, not commented ones', () => {
    const text = '\\input{a}\n\\include{ch/b}\n% \\input{no}\n\\subfile{c.tex}'
    expect(includedFiles(text)).toEqual(['a', 'ch/b', 'c.tex'])
  })
})

describe('findRoot', () => {
  it('is the file itself when it has a \\documentclass', async () => {
    expect(await findRoot('/p/main.tex', memoryIo({ '/p/main.tex': ROOT }))).toBe('/p/main.tex')
  })

  it('follows a "% !TEX root" comment, relative to the file', async () => {
    const io = memoryIo({ '/p/sections/intro.tex': '% !TEX root = ../main.tex\nHello', '/p/main.tex': ROOT })
    expect(await findRoot('/p/sections/intro.tex', io)).toBe('/p/main.tex')
  })

  it('finds the document in a folder above that inputs the file', async () => {
    const io = memoryIo({
      '/p/sections/intro.tex': 'Hello',
      '/p/main.tex': ROOT,
      '/p/other.tex': '\\documentclass{article}\n\\input{sections/methods}'
    })
    expect(await findRoot('/p/sections/intro.tex', io)).toBe('/p/main.tex')
  })

  it('is null for a fragment nothing includes', async () => {
    const io = memoryIo({ '/p/sections/orphan.tex': 'Hello', '/p/main.tex': ROOT })
    expect(await findRoot('/p/sections/orphan.tex', io)).toBe(null)
  })
})

describe('engineOption', () => {
  it('is pdflatex by default', async () => {
    expect(await engineOption('/p/main.tex', memoryIo({ '/p/main.tex': ROOT }))).toBe('-pdf')
  })

  it('follows a "% !TEX program" comment', async () => {
    const io = memoryIo({ '/p/main.tex': `% !TEX TS-program = XeLaTeX\n${ROOT}` })
    expect(await engineOption('/p/main.tex', io)).toBe('-pdfxe')
  })

  it('leaves the choice to a latexmkrc beside the document', async () => {
    const io = memoryIo({ '/p/main.tex': ROOT, '/p/.latexmkrc': '$pdf_mode = 4;' })
    expect(await engineOption('/p/main.tex', io)).toBe(null)
  })

  it('refuses an engine it does not know', async () => {
    const io = memoryIo({ '/p/main.tex': `% !TEX program = context\n${ROOT}` })
    await expect(engineOption('/p/main.tex', io)).rejects.toThrow(/Unknown TeX program/)
  })
})
