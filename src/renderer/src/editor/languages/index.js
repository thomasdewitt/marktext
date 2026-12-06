// The language layer for each kind of document (see common/filesystem/documentKind).
// A layer is what makes source read as formatted text; a kind without one is
// shown as it is.

const layers = {}

/**
 * @param {'markdown'|'latex'|'text'} kind
 * @returns {{extension: () => import('@codemirror/state').Extension,
 *            outline: (text: string) => Array<{level: number, title: string, line: number}>} | null}
 */
export const languageLayer = (kind) => layers[kind] || null
