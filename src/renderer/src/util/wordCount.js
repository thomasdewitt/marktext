/**
 * Count a text for the title bar.
 *
 * @param {string} text
 * @returns {{word: number, paragraph: number, character: number, all: number}}
 *   Words (a Chinese character counts as one), paragraphs (runs of lines
 *   between blank lines), characters without white space, and all characters.
 */
export const wordCount = (text) => {
  const paragraph = text.split(/\n{2,}/).filter((part) => part).length
  const withoutChinese = text.replace(/[一-龥]/g, '')
  const tokens = withoutChinese.split(/\s+/).filter((token) => token)
  const chinese = text.length - withoutChinese.length
  return {
    word: chinese + tokens.length,
    paragraph,
    character: tokens.reduce((sum, token) => sum + token.length, 0) + chinese,
    all: text.length
  }
}
