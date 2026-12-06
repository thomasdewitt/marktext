/**
 * Hi contributors!
 *
 * Before you edit or update codes in this file,
 * make sure you have read this below:
 * Commonmark Spec: https://spec.commonmark.org/0.29/
 * GitHub Flavored Markdown Spec: https://github.github.com/gfm/
 * Pandoc Markdown: https://pandoc.org/MANUAL.html#pandocs-markdown
 * The output markdown needs to obey the standards of these Spec.
 */

import { block as blockRules } from '../parser/marked/blockRules'

// The start of an HTML block that can follow a line of text with no blank line between
// (CommonMark kinds 1 to 6, as the lexer's paragraph rule has them).
const HTML_INTERRUPTS = new RegExp(`^ {0,3}(?:</?(?:${blockRules._tag})(?: |\n|/?>|$)|<(?:script|pre|style|!--))`, 'i')

class ExportMarkdown {
  constructor (blocks, listIndentation = 1, isGitlabCompatibilityEnabled = false) {
    this.blocks = blocks
    this.listType = [] // 'ul' or 'ol'
    // helper to translate the first tight item in a nested list
    this.isLooseParentList = true
    this.isGitlabCompatibilityEnabled = !!isGitlabCompatibilityEnabled

    // set and validate settings
    this.listIndentation = 'number'
    if (listIndentation === 'dfm') {
      this.listIndentation = 'dfm'
      this.listIndentationCount = 4
    } else if (typeof listIndentation === 'number') {
      this.listIndentationCount = Math.min(Math.max(listIndentation, 1), 4)
    } else {
      this.listIndentationCount = 1
    }
  }

  generate () {
    return this.translateBlocks2Markdown(this.blocks)
  }

  /**
   * `tightItem`: the blocks are the content of a tight list item. A block that can follow
   * a line of text directly (a code fence, an ATX heading, a blockquote, a paragraph of
   * HTML that markdown reads as an HTML block) follows the item's text with no blank line
   * there, which would make the list loose.
   */
  translateBlocks2Markdown (blocks, indent = '', listIndent = '', tightItem = false) {
    const result = []
    const separate = (block) => {
      const interrupts =
        (block.type === 'pre' && block.functionType === 'fencecode') ||
        (/^h[1-6]$/.test(block.type) && block.headingStyle === 'atx') ||
        block.type === 'blockquote' ||
        (block.type === 'p' && HTML_INTERRUPTS.test(block.children[0].text))
      if (!tightItem || !interrupts) this.insertLineBreak(result, indent)
    }

    for (const block of blocks) {
      switch (block.type) {
        case 'p':
        case 'hr': {
          separate(block)
          result.push(this.translateBlocks2Markdown(block.children, indent))
          break
        }
        case 'span': {
          result.push(this.normalizeParagraphText(block, indent))
          break
        }
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6': {
          separate(block)
          result.push(this.normalizeHeaderText(block, indent))
          break
        }
        case 'figure': {
          this.insertLineBreak(result, indent)
          switch (block.functionType) {
            case 'table': {
              const table = block.children[0]
              result.push(this.normalizeTable(table, indent))
              break
            }
            case 'html': {
              result.push(this.normalizeHTML(block, indent))
              break
            }
            case 'footnote': {
              result.push(this.normalizeFootnote(block, indent))
              break
            }
            case 'multiplemath': {
              result.push(this.normalizeMultipleMath(block, indent))
              break
            }
          }
          break
        }
        case 'li': {
          const insertNewLine = block.isLooseListItem

          // helper variable to correct the first tight item in a nested list
          this.isLooseParentList = insertNewLine
          if (insertNewLine) {
            this.insertLineBreak(result, indent)
          }
          result.push(this.normalizeListItem(block, indent + listIndent))
          this.isLooseParentList = true
          break
        }
        case 'ul': {
          const insertNewLine = this.isLooseParentList
          this.isLooseParentList = true
          if (insertNewLine) {
            this.insertLineBreak(result, indent)
          }

          this.listType.push({ type: 'ul', marker: this.listMarkerOf(block) })
          result.push(this.normalizeList(block, indent, listIndent))
          this.listType.pop()
          break
        }
        case 'ol': {
          const insertNewLine = this.isLooseParentList
          this.isLooseParentList = true
          if (insertNewLine) {
            this.insertLineBreak(result, indent)
          }
          const listCount = block.start !== undefined ? block.start : 1
          this.listType.push({ type: 'ol', listCount, marker: this.listMarkerOf(block) })
          result.push(this.normalizeList(block, indent, listIndent))
          this.listType.pop()
          break
        }
        case 'pre': {
          separate(block)
          if (block.functionType === 'frontmatter') {
            result.push(this.normalizeFrontMatter(block, indent))
          } else {
            result.push(this.normalizeCodeBlock(block, indent))
          }
          break
        }
        case 'blockquote': {
          separate(block)
          result.push(this.normalizeBlockquote(block, indent))
          break
        }
        default: {
          console.warn('translateBlocks2Markdown: Unknown block type:', block.type)
          break
        }
      }
    }
    return result.join('')
  }

  insertLineBreak (result, indent) {
    if (!result.length) return
    result.push(`${indent}\n`)
  }

  normalizeParagraphText (block, indent) {
    const { text } = block
    const lines = text.split('\n')
    return lines.map(line => `${indent}${line}`).join('\n') + '\n'
  }

  normalizeHeaderText (block, indent) {
    const { headingStyle, marker } = block
    const { text } = block.children[0]
    if (headingStyle === 'atx') {
      // A heading block is a heading of its level even when its text has no
      // marker (yet); the document must still be written out.
      const match = /^ {0,3}(#{1,6})(.*)/.exec(text) || [text, '#'.repeat(Number(block.type[1])), text]
      const atxHeadingText = `${match[1]} ${match[2].trim()}`
      return `${indent}${atxHeadingText}\n`
    } else if (headingStyle === 'setext') {
      const lines = text.trim().split('\n')
      return lines.map(line => `${indent}${line}`).join('\n') + `\n${indent}${marker.trim()}\n`
    }
  }

  normalizeBlockquote (block, indent) {
    const { children } = block
    const newIndent = `${indent}> `
    return this.translateBlocks2Markdown(children, newIndent)
  }

  normalizeFrontMatter (block, indent) { // preBlock
    let startToken
    let endToken
    switch (block.lang) {
      case 'yaml':
        startToken = '---\n'
        endToken = '---\n'
        break
      case 'toml':
        startToken = '+++\n'
        endToken = '+++\n'
        break
      case 'json':
        if (block.style === ';') {
          startToken = ';;;\n'
          endToken = ';;;\n'
        } else {
          startToken = '{\n'
          endToken = '}\n'
        }
        break
    }

    const result = []
    result.push(startToken)
    for (const line of block.children[0].children) {
      result.push(`${line.text}\n`)
    }
    result.push(endToken)
    return result.join('')
  }

  normalizeMultipleMath (block, /* figure */ indent) {
    const { isGitlabCompatibilityEnabled } = this
    let startToken = '$$'
    let endToken = '$$'
    if (isGitlabCompatibilityEnabled && block.mathStyle === 'gitlab') {
      startToken = '```math'
      endToken = '```'
    }

    const result = []
    result.push(`${indent}${startToken}\n`)
    for (const line of block.children[0].children[0].children) {
      result.push(`${indent}${line.text}\n`)
    }
    result.push(`${indent}${endToken}\n`)
    return result.join('')
  }

  normalizeCodeBlock (block, indent) {
    const result = []
    const codeContent = block.children[1].children[0]
    const textList = codeContent.text.split('\n')
    const { functionType } = block
    if (functionType === 'fencecode') {
      // Backticks, unless the language has one (a backtick fence cannot), and longer than
      // any run of the fence character that starts a line of the code, which would
      // otherwise close the block.
      const lang = block.lang || ''
      const char = lang.includes('`') ? '~' : '`'
      const run = char === '`' ? /^ {0,3}(`+)/ : /^ {0,3}(~+)/
      const longest = Math.max(2, ...textList.map(text => (run.exec(text) || ['', ''])[1].length))
      const fence = char.repeat(longest + 1)
      result.push(`${indent}${fence}${lang}\n`)
      textList.forEach(text => {
        result.push(`${indent}${text}\n`)
      })
      result.push(`${indent}${fence}\n`)
    } else {
      textList.forEach(text => {
        result.push(`${indent}    ${text}\n`)
      })
    }

    return result.join('')
  }

  normalizeHTML (block, indent) { // figure
    const result = []
    const codeContentText = block.children[0].children[0].children[0].text
    const lines = codeContentText.split('\n')
    for (const line of lines) {
      result.push(`${indent}${line}\n`)
    }
    return result.join('')
  }

  normalizeTable (table, indent) {
    const result = []
    const tableData = []
    const tHeader = table.children[0]
    const tBody = table.children[1]
    const escapeText = str => {
      // Escape every pipe that is not already escaped, including a leading
      // pipe or consecutive pipes. The previous pattern required a preceding
      // non-backslash character, so a cell like `|x` kept its leading pipe raw
      // and re-parsed as an extra column on reopen.
      return str.replace(/(?<!\\)\|/g, '\\|')
    }

    tableData.push(tHeader.children[0].children.map(th => escapeText(th.children[0].text).trim()))
    if (tBody) {
      tBody.children.forEach(bodyRow => {
        tableData.push(bodyRow.children.map(td => escapeText(td.children[0].text).trim()))
      })
    }

    // An edit can leave a row with more cells than the header: every row gets as many
    // columns as the widest (with empty cells), so that no text is dropped and the header
    // and delimiter rows still match.
    const columns = Math.max(...tableData.map(cells => cells.length))
    tableData.forEach(cells => cells.push(...Array(columns - cells.length).fill('')))
    const headerCells = tHeader.children[0].children
    const columnWidth = tableData[0].map((_, j) => ({ width: 5, align: headerCells[j] ? headerCells[j].align : '' }))

    // The rows themselves, not the table's `row` count, which an edit can leave stale.
    for (const cells of tableData) {
      cells.forEach((cell, j) => {
        columnWidth[j].width = Math.max(columnWidth[j].width, cell.length + 2) // a space each side
      })
    }
    tableData.forEach((r, i) => {
      const rs = indent + '|' + r.map((cell, j) => {
        const raw = ` ${cell + ' '.repeat(columnWidth[j].width)}`
        return raw.substring(0, columnWidth[j].width)
      }).join('|') + '|'
      result.push(rs)
      if (i === 0) {
        const cutOff = indent + '|' + columnWidth.map(({ width, align }) => {
          let raw = '-'.repeat(width - 2)
          switch (align) {
            case 'left':
              raw = `:${raw} `
              break
            case 'center':
              raw = `:${raw}:`
              break
            case 'right':
              raw = ` ${raw}:`
              break
            default:
              raw = ` ${raw} `
              break
          }
          return raw
        }).join('|') + '|'
        result.push(cutOff)
      }
    })
    return result.join('\n') + '\n'
  }

  normalizeList (block, indent, listIndent) {
    const { children } = block
    return this.translateBlocks2Markdown(children, indent, listIndent)
  }

  /**
   * The bullet (or the delimiter after the number) of a list: its first item's. Every
   * item is written with it, since another one there would start a new list.
   */
  listMarkerOf (list) {
    return list.children.length ? list.children[0].bulletMarkerOrDelimiter : undefined
  }

  normalizeListItem (block, indent) {
    const result = []
    const listInfo = this.listType[this.listType.length - 1]
    const isUnorderedList = listInfo.type === 'ul'
    let { children } = block
    const bulletMarkerOrDelimiter = listInfo.marker
    let itemMarker

    if (isUnorderedList) {
      itemMarker = bulletMarkerOrDelimiter ? `${bulletMarkerOrDelimiter} ` : '- '
    } else {
      // NOTE: GitHub and Bitbucket limit the list count to 99 but this is nowhere defined.
      //  We limit the number to 99 for Daring Fireball Markdown to prevent indentation issues.
      let n = listInfo.listCount
      if ((this.listIndentation === 'dfm' && n > 99) || n > 999999999) {
        n = 1
      }
      listInfo.listCount++

      const delimiter = bulletMarkerOrDelimiter || '.'
      itemMarker = `${n}${delimiter} `
    }

    // Subsequent paragraph indentation
    const newIndent = indent + ' '.repeat(itemMarker.length)

    // New list indentation. We already added one space to the indentation
    let listIndent = ''
    const { listIndentation } = this
    if (listIndentation === 'dfm') {
      listIndent = ' '.repeat(4 - itemMarker.length)
    } else if (listIndentation === 'number') {
      listIndent = ' '.repeat(this.listIndentationCount - 1)
    }

    // TODO: Indent subsequent paragraphs by one tab. - not important
    //  Problem: "translateBlocks2Markdown" use "indent" in spaces to indent elements. How should
    //  we integrate tabs in blockquotes and subsequent paragraphs and how to combine with spaces?
    //  I don't know how to combine tabs and spaces and it seems not specified, so work for another day.

    if (isUnorderedList && block.listItemType === 'task') {
      const firstChild = children[0]
      itemMarker += firstChild.checked ? '[x] ' : '[ ] '
      children = children.slice(1)
    }

    result.push(`${indent}${itemMarker}`)
    const tight = !block.isLooseListItem
    result.push(this.translateBlocks2Markdown(children, newIndent, listIndent, tight).substring(newIndent.length))
    return result.join('')
  }

  normalizeFootnote (block, indent) {
    const result = []
    const identifier = block.children[0].text
    result.push(`${indent}[^${identifier}]:`)
    const hasMultipleBlocks = block.children.length > 2 || block.children[1].type !== 'p'
    if (hasMultipleBlocks) {
      result.push('\n')
      const newIndent = indent + ' '.repeat(4)
      result.push(this.translateBlocks2Markdown(block.children.slice(1), newIndent))
    } else {
      result.push(' ')
      const paragraphContent = block.children[1].children[0]
      result.push(this.normalizeParagraphText(paragraphContent, indent))
    }

    return result.join('')
  }
}

export default ExportMarkdown
