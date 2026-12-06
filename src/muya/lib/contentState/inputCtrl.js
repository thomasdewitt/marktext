import selection from '../selection'
import { getTextContent } from '../selection/dom'
import { beginRules } from '../parser/rules'
import { tokenizer } from '../parser/'
import { splitInline, joinInline } from '../parser/splitInline'
import { CLASS_OR_ID } from '../config'
import { CLOSING_CHAR, OPENING_CHAR, closingCharToInsert, typesOverClosingChar } from './autoPair'

// TODO: refactor later.
let renderCodeBlockTimer = null

const inputCtrl = ContentState => {
  // Input @ to quick insert paragraph
  ContentState.prototype.checkQuickInsert = function (block) {
    const { type, text, functionType } = block
    if (type !== 'span' || functionType !== 'paragraphContent') return false
    return /^@\S*$/.test(text)
  }

  ContentState.prototype.checkCursorInTokenType = function (functionType, text, offset, type) {
    if (!/atxLine|paragraphContent|cellContent/.test(functionType)) {
      return false
    }

    const tokens = tokenizer(text, {
      hasBeginRules: false,
      options: this.muya.options
    })
    return tokens.filter(t => t.type === type).some(t => offset >= t.range.start && offset <= t.range.end)
  }

  // How the text of `block` is tokenized when it is rendered.
  ContentState.prototype.tokenizerOptionsOf = function (block) {
    return {
      hasBeginRules: /paragraphContent|atxLine/.test(block.functionType),
      labels: this.stateRender.labels,
      options: this.muya.options
    }
  }

  // Break the text of `block` in two at `offset`, keeping the inline formats around the
  // break whole on both sides. Returns `{ pre, post, caret }`, `caret` being the cursor's
  // offset in `post`.
  ContentState.prototype.splitTextAt = function (block, offset) {
    return splitInline(block.text, offset, this.tokenizerOptionsOf(block))
  }

  // The text that is left when a selection from `startOffset` in `startBlock` to
  // `endOffset` in `endBlock` is removed, and the offset in it where the two ends meet.
  // Between two lines of running text, inline formats cut by the selection stay whole.
  // `typed` is text that takes the selection's place.
  ContentState.prototype.joinTextAcross = function (startBlock, startOffset, endBlock, endOffset, typed = '') {
    const isProse = (block) => /^(?:paragraphContent|atxLine)$/.test(block.functionType)
    const startText =
      startBlock.text.substring(0, startOffset) + typed + startBlock.text.substring(startOffset)
    startOffset += typed.length
    if (startBlock !== endBlock && isProse(startBlock) && isProse(endBlock)) {
      return joinInline(startText, startOffset, endBlock.text, endOffset, this.tokenizerOptionsOf(startBlock))
    }
    return {
      text: startText.substring(0, startOffset) + endBlock.text.substring(endOffset),
      caret: startOffset
    }
  }

  /**
   * Delete the selection from the block tree and leave the caret where it began; false
   * when there is none to delete, or when it is not one this can delete. Cut comes here,
   * and typing, Backspace and Delete over a selection that spans blocks: the browser's
   * own deletion merges the blocks' elements in ways the block tree cannot follow.
   * Lines of text (paragraphs, headings, table cells) at the two ends are joined into one.
   * A code, math or HTML block at an end stays a block of its own: the selected part of
   * its text goes, and the text before or after the selection stays in it.
   */
  ContentState.prototype.deleteSelection = function () {
    const { start, end } = selection.getCursorRange()
    if (!start || !end || (start.key === end.key && start.offset === end.offset)) {
      return false
    }
    const startBlock = this.getBlock(start.key)
    const endBlock = this.getBlock(end.key)
    const isText = (block) => /^(?:paragraphContent|atxLine|cellContent)$/.test(block.functionType)
    if (start.key !== end.key && !(isText(startBlock) && isText(endBlock))) {
      return this.deleteSelectionAcrossCode(start, end, startBlock, endBlock, isText)
    }
    this.history.commitPending()
    const { text, caret } = this.joinTextAcross(startBlock, start.offset, endBlock, end.offset)
    startBlock.text = text
    if (start.key !== end.key) {
      this.removeBlocks(startBlock, endBlock)
      this.joinListsAfter(startBlock)
    }
    const cursor = { key: start.key, offset: caret }
    this.cursor = { start: cursor, end: { ...cursor }, noHistory: true }
    this.checkInlineUpdate(startBlock)
    // One undo step, recorded once the tree is final.
    this.history.push({ blocks: this.blocks, renderRange: this.renderRange, cursor: this.cursor })
    this.partialRender()
    return true
  }

  // `deleteSelection` for a selection with a code, math or HTML block (a `pre`) at one end.
  ContentState.prototype.deleteSelectionAcrossCode = function (start, end, startBlock, endBlock, isText) {
    const startUnit = isText(startBlock) ? startBlock : this.closest(startBlock, 'pre')
    const endUnit = isText(endBlock) ? endBlock : this.closest(endBlock, 'pre')
    if (!startUnit || !endUnit || startUnit === endUnit) {
      return false
    }
    this.history.commitPending()
    startBlock.text = startBlock.text.substring(0, start.offset)
    endBlock.text = endBlock.text.substring(end.offset)
    this.removeBlocks(startUnit, endUnit, false)
    const cursor = { key: start.key, offset: start.offset }
    this.cursor = { start: cursor, end: { ...cursor }, noHistory: true }
    if (isText(startBlock)) this.checkInlineUpdate(startBlock)
    this.history.push({ blocks: this.blocks, renderRange: this.renderRange, cursor: this.cursor })
    this.render()
    return true
  }

  ContentState.prototype.checkNotSameToken = function (functionType, oldText, text) {
    if (!/atxLine|paragraphContent|cellContent/.test(functionType)) {
      return false
    }

    const oldTokens = tokenizer(oldText, {
      options: this.muya.options
    })
    const tokens = tokenizer(text, {
      options: this.muya.options
    })

    const oldCache = {}
    const cache = {}

    for (const { type } of oldTokens) {
      if (oldCache[type]) {
        oldCache[type]++
      } else {
        oldCache[type] = 1
      }
    }

    for (const { type } of tokens) {
      if (cache[type]) {
        cache[type]++
      } else {
        cache[type] = 1
      }
    }

    if (Object.keys(oldCache).length !== Object.keys(cache).length) {
      return true
    }

    for (const key of Object.keys(oldCache)) {
      if (!cache[key] || oldCache[key] !== cache[key]) {
        return true
      }
    }

    return false
  }

  ContentState.prototype.inputHandler = function (event, notEqual = false) {
    const { start, end } = selection.getCursorRange()
    if (!start || !end) {
      return
    }

    const { start: oldStart, end: oldEnd } = this.cursor
    const key = start.key
    const block = this.getBlock(key)
    const paragraph = document.querySelector(`#${key}`)

    // Fix issue 1447
    // Fixme: any better solution?
    if (
      oldStart.key === oldEnd.key &&
      oldStart.offset === oldEnd.offset &&
      block.text.endsWith('\n') &&
      oldStart.offset === block.text.length &&
      event.inputType === 'insertText'
    ) {
      event.preventDefault()
      block.text += event.data
      this.setCaret(key, block.text.length)
      this.singleRender(block)
      return this.inputHandler(event, true)
    }

    let text = getTextContent(paragraph, [CLASS_OR_ID.AG_MATH_RENDER, CLASS_OR_ID.AG_RUBY_RENDER])

    let needRender = false
    let needRenderAll = false
    // The last selection spanned blocks and the browser replaced it: the caret is where it
    // began. A caret anywhere else means the page's selection had moved on without the
    // editor's (after a redo, say), and there is no span to remove.
    if (oldStart.key !== oldEnd.key && start.key === oldStart.key) {
      const startBlock = this.getBlock(oldStart.key)
      const startOutmostBlock = this.findOutMostBlock(startBlock)
      const endBlock = this.getBlock(oldEnd.key)
      const endOutmostBlock = this.findOutMostBlock(endBlock)
      if (startBlock.functionType === 'languageInput') {
        // fix #918.
        if (startOutmostBlock === endOutmostBlock && !endBlock.nextSibling) {
          this.removeBlocks(startBlock, endBlock, false)
          endBlock.text = ''
        } else if (startOutmostBlock !== endOutmostBlock) {
          const preBlock = this.getParent(startBlock)
          const pBlock = this.createBlock('p')
          this.removeBlocks(startBlock, endBlock)
          startBlock.functionType = 'paragraphContent'
          this.appendChild(pBlock, startBlock)
          this.insertBefore(pBlock, preBlock)
          this.removeBlock(preBlock)
        } else {
          this.removeBlocks(startBlock, endBlock)
        }
      } else if (startBlock.functionType === 'paragraphContent' &&
        start.key === end.key && oldStart.key === start.key && oldEnd.key !== end.key) {
        // GH#2269: The end block will lose all soft-lines when removing multiple paragraphs and `oldEnd`
        //          includes soft-line breaks. The normal text from `oldEnd` is moved into the `start`
        //          block but the remaining soft-lines (separated by \n) not. We have to append the
        //          remaining text (soft-lines) to the new start block.
        const matchBreak = /(?<=.)\n./.exec(endBlock.text)
        if (matchBreak && matchBreak.index > 0) {
          // Skip if end block is fully selected and the cursor is in the next line (e.g. via keyboard).
          const lineOffset = matchBreak.index
          if (oldEnd.offset <= lineOffset) {
            text += endBlock.text.substring(lineOffset)
          }
        }
        this.removeBlocks(startBlock, endBlock)
      } else {
        this.removeBlocks(startBlock, endBlock)
      }
      this.joinListsAfter(startBlock)
      // The browser removed the selection from the rendered text, where it can take one
      // marker of a pair (`**`) and leave the other. Remove it from the markdown instead.
      const head = startBlock.text.substring(0, oldStart.offset)
      const tail = endBlock.text.substring(oldEnd.offset)
      if (
        block === startBlock &&
        start.key === end.key &&
        text.length >= head.length + tail.length &&
        text.startsWith(head) &&
        text.endsWith(tail)
      ) {
        const typed = text.substring(head.length, text.length - tail.length)
        const joined = this.joinTextAcross(startBlock, oldStart.offset, endBlock, oldEnd.offset, typed)
        text = joined.text
        start.offset = end.offset = joined.caret
      }
      if (this.blocks.length === 1) {
        needRenderAll = true
      }
      needRender = true
    }

    // auto pair (not need to auto pair in math block)
    if (block && (block.text !== text || notEqual)) {
      if (
        start.key === end.key &&
        start.offset === end.offset &&
        event.type === 'input'
      ) {
        const { offset } = start
        const { autoPairBracket, autoPairMarkdownSyntax } = this.muya.options
        const inputChar = text.charAt(+offset - 1)
        const postInputChar = text.charAt(+offset)

        if (/^delete/.test(event.inputType)) {
          // handle `deleteContentBackward` or `deleteContentForward`
          const deletedChar = block.text[offset]
          if (event.inputType === 'deleteContentBackward' && postInputChar === CLOSING_CHAR[deletedChar]) {
            needRender = true
            text = text.substring(0, offset) + text.substring(offset + 1)
          }
          if (event.inputType === 'deleteContentForward' && inputChar === OPENING_CHAR[deletedChar]) {
            needRender = true
            start.offset -= 1
            end.offset -= 1
            text = text.substring(0, offset - 1) + text.substring(offset)
          }
        } else if (event.data === inputChar) {
          if (typesOverClosingChar(text, offset, { autoPairBracket, autoPairMarkdownSyntax })) {
            needRender = true
            text = text.substring(0, offset) + text.substring(offset + 1)
          } else {
            // Only the markdown markers need to know whether they are typed into code or math.
            const isLiteral =
              /[_$]/.test(inputChar) &&
              (block.functionType === 'codeContent' ||
                ['inline_math', 'display_math', 'inline_code'].some((type) =>
                  this.checkCursorInTokenType(block.functionType, text, offset, type)
                ))
            const closingChar = closingCharToInsert(text, offset, {
              autoPairBracket,
              autoPairMarkdownSyntax,
              isLiteral
            })
            if (closingChar) {
              needRender = true
              text = text.substring(0, offset) + closingChar + text.substring(offset)
            }
          }
        }
      }

      if (this.checkNotSameToken(block.functionType, block.text, text)) {
        needRender = true
      }

      // Just work for `Shift + Enter` to create a soft and hard line break.
      if (
        block.text.endsWith('\n') &&
        start.offset === text.length &&
        (event.inputType === 'insertText' || event.type === 'compositionend')
      ) {
        block.text += event.data
        start.offset++
        end.offset++
      } else if (
        block.text.length === oldStart.offset &&
        block.text[oldStart.offset - 2] === '\n' &&
        event.inputType === 'deleteContentBackward'
      ) {
        block.text = block.text.substring(0, oldStart.offset - 1)
        start.offset = block.text.length
        end.offset = block.text.length
      } else {
        block.text = text
      }

      // Update code block language when modify code block identifer
      if (block.functionType === 'languageInput') {
        const parent = this.getParent(block)
        parent.lang = block.text
      }

      if (beginRules.reference_definition.test(text)) {
        needRenderAll = true
      }
    }

    const checkQuickInsert = this.checkQuickInsert(block)
    if (checkQuickInsert) {
      const rect = paragraph.getBoundingClientRect()
      const reference = this.getPositionReference()
      reference.getBoundingClientRect = function () {
        const { x, y, left, top, height, bottom } = rect

        return Object.assign({}, {
          left,
          x,
          top,
          y,
          bottom,
          height,
          width: 0,
          right: left
        })
      }

      this.muya.eventCenter.dispatch('muya-quick-insert', reference, block, true)
    } else {
      this.muya.eventCenter.dispatch('muya-quick-insert', null, block, false)
    }

    // Throttle render if edit in code block.
    if (block && block.type === 'span' && block.functionType === 'codeContent') {
      this.cursor = { start, end }
      if (renderCodeBlockTimer) {
        clearTimeout(renderCodeBlockTimer)
      }
      if (needRender) {
        this.partialRender()
      } else {
        renderCodeBlockTimer = setTimeout(() => {
          this.partialRender()
        }, 300)
      }
      return
    }

    // The new text may change what kind of block this is (a heading whose
    // marker was typed over is a paragraph). The undo step is recorded after
    // that, so it never holds a block whose type contradicts its text.
    const cursorBeforeInput = this.cursor
    this.cursor = { start, end, noHistory: true }

    const checkMarkedUpdate = /atxLine|paragraphContent|cellContent/.test(block.functionType)
      ? this.checkNeedRender()
      : false
    let inlineUpdatedBlock = null
    if (/atxLine|paragraphContent|cellContent|thematicBreakLine/.test(block.functionType)) {
      inlineUpdatedBlock = this.isCollapse() && this.checkInlineUpdate(block)
    }
    this.currentCursor.noHistory = false
    this.recordHistory(cursorBeforeInput)

    // just for fix #707,need render All if in combines pre list and next list into one list.
    if (inlineUpdatedBlock) {
      const liBlock = this.getParent(inlineUpdatedBlock)
      if (liBlock && liBlock.type === 'li' && liBlock.preSibling && liBlock.nextSibling) {
        needRenderAll = true
      }
    }

    if (checkMarkedUpdate || inlineUpdatedBlock || needRender) {
      return needRenderAll ? this.render() : this.partialRender()
    }
  }
}

export default inputCtrl
