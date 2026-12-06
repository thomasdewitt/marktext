const DATE_FILENAME_REG = /^(\d{1,2})-(\d{1,2})-(\d{2})(?:\s+([^.]+))?(?:\.md)?$/i

export const escapeRegExp = (text = '') => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Reads the editor's current selection off the tab's searchMatches state so
// 'Find in Folder' can pre-fill the query. The selected text lives on the
// `value` field (set by SELECTION_CHANGE); guard against no open tab, where
// searchMatches is undefined.
export const getSelectedText = (searchMatches) => {
  const value = searchMatches?.value
  return typeof value === 'string' ? value : ''
}

// The date in a note's name, "M-D-YY" with anything after a space ("3-14-26 notes.md"),
// as `{ time }`; null when there is none or it is not a real day.
export const parseDateFromFilename = (name) => {
  const match = name?.trim().match(DATE_FILENAME_REG)
  if (!match) return null
  const [month, day, year] = match.slice(1, 4).map(Number)
  const date = new Date(Date.UTC(2000 + year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? { time: date.getTime() } : null
}

export const compareSearchResults = (a, b, pathApi) => {
  const aName = pathApi.basename(a.filePath)
  const bName = pathApi.basename(b.filePath)

  const aDate = parseDateFromFilename(aName)
  const bDate = parseDateFromFilename(bName)

  if (aDate && bDate) {
    if (aDate.time !== bDate.time) {
      return bDate.time - aDate.time
    }
    return aName.localeCompare(bName, undefined, { sensitivity: 'base', numeric: true })
  } else if (aDate) {
    return 1
  } else if (bDate) {
    return -1
  }

  return aName.localeCompare(bName, undefined, { sensitivity: 'base', numeric: true })
}

export const collectProjectFiles = (node, output = []) => {
  if (!node) {
    return output
  }

  if (Array.isArray(node.files)) {
    for (const file of node.files) {
      if (file?.isMarkdown && file.pathname) {
        output.push(file.pathname)
      }
    }
  }

  if (Array.isArray(node.folders)) {
    for (const folder of node.folders) {
      collectProjectFiles(folder, output)
    }
  }

  return output
}

export const buildFilenameRegex = (keyword, { isCaseSensitive, isWholeWord, isRegexp }) => {
  if (!keyword) {
    return { regex: null }
  }

  const flags = isCaseSensitive ? 'g' : 'gi'

  try {
    if (isRegexp) {
      const pattern = isWholeWord ? `\\b(?:${keyword})\\b` : keyword
      return { regex: new RegExp(pattern, flags) }
    }

    const escaped = escapeRegExp(keyword)
    const pattern = isWholeWord ? `\\b${escaped}\\b` : escaped
    return { regex: new RegExp(pattern, flags) }
  } catch (error) {
    return { regex: null, error }
  }
}

export const appendFilenameMatches = ({
  results,
  projectTree,
  keyword,
  isCaseSensitive,
  isWholeWord,
  isRegexp,
  pathApi
}) => {
  if (!projectTree?.pathname) {
    return {
      results
    }
  }

  const { regex, error } = buildFilenameRegex(keyword, {
    isCaseSensitive,
    isWholeWord,
    isRegexp
  })

  if (!regex) {
    return {
      results,
      error
    }
  }

  const augmentedResults = [...results]
  const resultMap = new Map()

  for (const item of augmentedResults) {
    if (item?.filePath) {
      resultMap.set(pathApi.normalize(item.filePath), item)
    }
  }

  const allFiles = collectProjectFiles(projectTree)

  for (const filePath of allFiles) {
    regex.lastIndex = 0
    const fileName = pathApi.basename(filePath)
    const matches = []
    let match

    while ((match = regex.exec(fileName)) !== null) {
      const text = match[0]
      const start = match.index
      const end = start + text.length

      matches.push({
        matchText: text,
        lineText: fileName,
        range: [
          [0, start],
          [0, end]
        ],
        leadingContextLines: [],
        trailingContextLines: []
      })

      if (text === '') {
        regex.lastIndex += 1
        if (regex.lastIndex > fileName.length) {
          break
        }
      }
    }

    if (!matches.length) {
      continue
    }

    const normalizedPath = pathApi.normalize(filePath)
    const existing = resultMap.get(normalizedPath)

    if (existing) {
      existing.matches = [...matches, ...existing.matches]
    } else {
      const entry = {
        filePath,
        matches
      }
      augmentedResults.push(entry)
      resultMap.set(normalizedPath, entry)
    }
  }

  return {
    results: augmentedResults
  }
}

/**
 * Where a search hit is in a document's current text.
 *
 * The search reads files from disk, but an open tab's text can differ from
 * the file (unsaved edits, or lines the editor re-wrote on opening), so the
 * hit's line number may be off. Find the hit's line by its text instead,
 * taking the occurrence nearest to the reported line.
 *
 * @param {string} markdown The document's current text.
 * @param {string} lineText The full text of the line the hit is on.
 * @param {number} line The line number the search reported.
 * @returns {number} The line to use, or -1 if the text has no such line.
 */
export const locateHitLine = (markdown, lineText, line) => {
  const lines = markdown.split('\n')
  const wanted = lineText.replace(/\r$/, '')
  let best = -1
  lines.forEach((text, index) => {
    if (text === wanted && (best === -1 || Math.abs(index - line) < Math.abs(best - line))) {
      best = index
    }
  })
  return best
}
