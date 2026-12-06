// Converting between the two ways of naming a place in the text: an offset
// into the document (what CodeMirror uses) and a line and column (what LaTeX,
// SyncTeX and the sidebar use). Lines count from 1, columns from 0, and a
// column counts UTF-16 units, as a JavaScript string index does.
//
// A position outside the document is moved to the nearest place inside it:
// the callers are jumps (a click in the PDF, a heading in the sidebar) made
// against text that may have changed since the position was worked out.

/** @param {import('@codemirror/state').Text} doc */
export const toOffset = (doc, { line, column = 0 }) => {
  const number = Math.min(Math.max(Math.trunc(line), 1), doc.lines)
  const { from, length } = doc.line(number)
  return from + Math.min(Math.max(Math.trunc(column), 0), length)
}

/** @param {import('@codemirror/state').Text} doc */
export const toPosition = (doc, offset) => {
  const line = doc.lineAt(Math.min(Math.max(offset, 0), doc.length))
  return { line: line.number, column: offset - line.from }
}
