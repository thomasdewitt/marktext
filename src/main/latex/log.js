// What went wrong in a LaTeX run, read from its `.log`.
//
// The run is made with -file-line-error and without line wrapping (see
// build.js), so an error is one line of the form
//
//   ./sections/intro.tex:93: Undefined control sequence.
//
// Warnings are the lines LaTeX and its packages mark as such; box warnings
// (over- and underfull) are left out.

import path from 'path'

const ERROR = /^(.+?\.[A-Za-z0-9]+):(\d+): (.+)$/
// An error raised with no file known (rare with -file-line-error): "! message",
// with the line given a little further down as "l.93 ...".
const BARE_ERROR = /^! (.+)$/
const BARE_LINE = /^l\.(\d+) /
const WARNING = /^(?:LaTeX|Package \S+|Class \S+|pdfTeX) [Ww]arning[: ]\s*(.+)$/
const INPUT_LINE = /on input line (\d+)\.?\s*$/

/**
 * @param {string} log The text of the `.log`.
 * @param {string} cwd The folder the run was made in; file names in the log are relative to it.
 * @returns {{errors: Array<{file: string|null, line: number|null, message: string}>,
 *            warnings: Array<{line: number|null, message: string}>}}
 */
export const parseLog = (log, cwd) => {
  const errors = []
  const warnings = []
  const lines = log.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let match
    if ((match = ERROR.exec(line))) {
      errors.push({ file: path.resolve(cwd, match[1]), line: Number(match[2]), message: match[3].trim() })
    } else if ((match = BARE_ERROR.exec(line))) {
      let number = null
      for (let j = i + 1; j < Math.min(i + 12, lines.length); j++) {
        const at = BARE_LINE.exec(lines[j])
        if (at) {
          number = Number(at[1])
          break
        }
      }
      errors.push({ file: null, line: number, message: match[1].trim() })
    } else if ((match = WARNING.exec(line))) {
      const at = INPUT_LINE.exec(match[1])
      warnings.push({
        line: at ? Number(at[1]) : null,
        message: match[1].replace(INPUT_LINE, '').trim().replace(/\.$/, '')
      })
    }
  }
  return { errors, warnings }
}

/**
 * The errors BibTeX wrote to its log (`.blg`): "Repeated entry---line 3192 of
 * file sources.bib". Marked `bibliography`, because the PDF is whole without
 * them (the entry is skipped) and is still the document's PDF.
 *
 * @param {string} blg
 * @param {string} cwd The folder the bibliography files are named from.
 * @returns {Array<{file: string, line: number, message: string, bibliography: true}>}
 */
export const parseBibLog = (blg, cwd) =>
  [...blg.matchAll(/^(.+?)---line (\d+) of file (.+)$/gm)].map(([, message, line, file]) => ({
    file: path.resolve(cwd, file.trim()),
    line: Number(line),
    message: `BibTeX: ${message.trim()}`,
    bibliography: true
  }))
