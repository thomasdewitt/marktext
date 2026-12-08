// Documents a new file can start from instead of empty, offered under
// File > New from Template and by right-clicking the tab bar's "+". Each is a
// file in `static/templates/`, shipped with the app.
//
//   id        what the renderer and the menu send to the main process
//   labelKey  its name in the menus (static/locales)
//   file      the file in static/templates/
//   filename  the name the save dialog suggests
//   extension what the new file must end in, whatever is typed in the dialog

export const TEMPLATES = [
  {
    id: 'referee-report',
    labelKey: 'templates.refereeReport',
    file: 'referee-report.tex',
    filename: 'Referee report.tex',
    extension: '.tex'
  }
]

export const findTemplate = (id) => TEMPLATES.find((template) => template.id === id) || null

const MARKDOWN_EXTENSION = /\.(md|markdown)$/i

// The path a template's file is made at, from the one the save dialog gave: a
// Markdown extension is swapped for the template's, and the template's is
// added if it is missing ("review" -> "review.tex", "review.md" ->
// "review.tex", "review.v2" -> "review.v2.tex").
export const templatePath = (filePath, template) => {
  if (filePath.toLowerCase().endsWith(template.extension)) return filePath
  return filePath.replace(MARKDOWN_EXTENSION, '') + template.extension
}
