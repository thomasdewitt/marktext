// Text into HTML and back: the five characters HTML gives a meaning.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }
const UNESCAPES = Object.fromEntries(Object.entries(ESCAPES).map(([char, entity]) => [entity, char]))

/** `str` with &, <, >, ' and " written as entities. */
export const escapeHTML = (str) => str.replace(/[&<>'"]/g, (char) => ESCAPES[char])

/** `str` with the five entities escapeHTML writes read back. */
export const unescapeHTML = (str) => str.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => UNESCAPES[entity])
