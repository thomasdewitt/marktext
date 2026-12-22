// Ranking for the command palette and Quick Open: every word typed has to be
// found, in any order, as a run of letters or else as letters in sequence.

// How well `word` is found in `text` (both lower case): 0 when it is not.
// `nameStart` is where the part that matters most begins (a path's file name).
const scoreWord = (word, text, nameStart) => {
  // The last place it occurs is the one nearest the name.
  const at = text.lastIndexOf(word)
  if (at !== -1) {
    const inName = at >= nameStart
    const startsWord = at === 0 || /[^\p{L}\p{N}]/u.test(text[at - 1])
    return 100 + (inName ? 100 : 0) + (inName && at === nameStart ? 60 : 0) + (startsWord ? 40 : 0)
  }
  let from = 0
  let first = -1
  for (const letter of word) {
    const found = text.indexOf(letter, from)
    if (found === -1) return 0
    if (first === -1) first = found
    from = found + 1
  }
  // Letters far apart are hardly a match.
  const spread = (from - first) / word.length
  return spread > 4 ? 0 : 40 / spread
}

/**
 * The items that match `query`, best first; equally good ones keep their
 * order, shorter text before longer. All of them for an empty query.
 *
 * @param {string} query
 * @param {T[]} items
 * @param {(item: T) => string} textOf
 * @param {(text: string) => number} [nameStartOf] Where the most telling part of a text begins.
 * @returns {T[]}
 * @template T
 */
export const rank = (query, items, textOf, nameStartOf = () => 0) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return items
  const hits = []
  for (const item of items) {
    const text = textOf(item).toLowerCase()
    const nameStart = nameStartOf(text)
    let total = 0
    for (const word of words) {
      const score = scoreWord(word, text, nameStart)
      if (!score) {
        total = 0
        break
      }
      total += score
    }
    if (total) hits.push({ item, score: total, length: text.length })
  }
  return hits.sort((a, b) => b.score - a.score || a.length - b.length).map(({ item }) => item)
}
