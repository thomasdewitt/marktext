// Colours for code in a named language: a Markdown fence's ```python, a LaTeX
// minted's {python} or lstlisting's [language=Python]. Prism (which the HTML
// export already uses) reads the code, and its tokens become marks of five
// classes (theme.js): mt-code-keyword, mt-code-string, mt-code-comment,
// mt-code-number, mt-code-name (functions, classes, built-ins, properties).
// Everything else (operators, punctuation, plain names) keeps the code's colour.
//
// A grammar is loaded the first time a language is asked for. Until it has
// loaded the code is plain; then every editor that holds `codeLanguages` is
// told (`codeLanguageLoaded`) and draws again.

import { StateEffect } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import Prism from 'prismjs'
import components from 'prismjs/components.js'
import initLoadLanguage, { transformAliasToOrigin } from '../../export/prismLanguages'

// Prism's token types (and aliases) and the class of each. A token without
// one takes the class of the token it is in; `interpolation` (the code inside
// a template string) takes none, so it is not coloured as the string.
const CLASSES = {
  comment: 'mt-code-comment',
  prolog: 'mt-code-comment',
  doctype: 'mt-code-comment',
  cdata: 'mt-code-comment',
  string: 'mt-code-string',
  char: 'mt-code-string',
  'template-string': 'mt-code-string',
  'attr-value': 'mt-code-string',
  regex: 'mt-code-string',
  keyword: 'mt-code-keyword',
  important: 'mt-code-keyword',
  atrule: 'mt-code-keyword',
  tag: 'mt-code-keyword',
  selector: 'mt-code-keyword',
  number: 'mt-code-number',
  boolean: 'mt-code-number',
  constant: 'mt-code-number',
  symbol: 'mt-code-number',
  function: 'mt-code-name',
  'class-name': 'mt-code-name',
  builtin: 'mt-code-name',
  'attr-name': 'mt-code-name',
  property: 'mt-code-name',
  decorator: 'mt-code-name',
  interpolation: null
}

const classOf = (token) => {
  if (token.type in CLASSES) return CLASSES[token.type]
  const aliases = Array.isArray(token.alias) ? token.alias : token.alias ? [token.alias] : []
  for (const alias of aliases) if (alias in CLASSES) return CLASSES[alias]
  return undefined
}

/** Prism's token stream as [{ from, to, class }], offsets from `offset`. */
const flatten = (stream, offset, inherited, out) => {
  for (const token of Array.isArray(stream) ? stream : [stream]) {
    if (typeof token === 'string') {
      if (inherited && token.length) out.push({ from: offset, to: offset + token.length, class: inherited })
      offset += token.length
      continue
    }
    const own = classOf(token)
    const cls = own === undefined ? inherited : own
    if (typeof token.content === 'string') {
      if (cls && token.length) out.push({ from: offset, to: offset + token.length, class: cls })
    } else {
      flatten(token.content, offset, cls, out)
    }
    offset += token.length
  }
  return out
}

/**
 * Prism's name for the language a code block is tagged with, or null when
 * Prism does not know it: `py` → python, `{.python}` → python, `text` → null.
 *
 * @param {string} tag A fence's info string, a minted argument, an lstlisting language.
 */
export const codeLanguage = (tag) => {
  const word = /^\s*\{?\.?([\w+#-]+)/.exec(tag)?.[1]?.toLowerCase()
  if (!word) return null
  const [name] = transformAliasToOrigin([word])
  return name !== 'meta' && name in components.languages ? name : null
}

const loadLanguages = initLoadLanguage(Prism)
const loading = new Map() // language → the promise of its grammar
const listeners = new Set()

/** Load a language's grammar; resolves once it is in Prism.languages. */
export const loadCodeLanguage = (lang) => {
  if (!loading.has(lang)) {
    loading.set(
      lang,
      loadLanguages([lang]).then(
        () => {
          for (const listener of listeners) listener(lang)
        },
        (error) => {
          console.error(`The colours of ${lang} code could not be loaded:`, error)
        }
      )
    )
  }
  return loading.get(lang)
}

// The tokens of the last blocks read, so that a caret move or a scroll does
// not read a block again. Oldest first.
const CACHE_SIZE = 64
const cache = new Map()

/**
 * The marks that colour `code` as `lang`: [{ from, to, class }] with offsets in
 * `code`. Empty while the language's grammar is still loading (it is asked for
 * here; see `codeLanguages`).
 *
 * @param {string} code
 * @param {string} lang A name `codeLanguage` returned.
 */
export const codeTokens = (code, lang) => {
  const grammar = Prism.languages[lang]
  if (!grammar) {
    loadCodeLanguage(lang)
    return []
  }
  const key = lang + '\n' + code
  let tokens = cache.get(key)
  if (tokens) {
    cache.delete(key)
  } else {
    tokens = flatten(Prism.tokenize(code, grammar), 0, null, [])
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value)
  }
  cache.set(key, tokens)
  return tokens
}

/** Sent to an editor when a language's grammar has loaded: code in it can be coloured now. */
export const codeLanguageLoaded = StateEffect.define()

/** Whether a view update carries `codeLanguageLoaded`. */
export const codeLanguageLoadedIn = (update) =>
  update.transactions.some((tr) => tr.effects.some((effect) => effect.is(codeLanguageLoaded)))

/** Tells this editor when a language's grammar has loaded. */
export const codeLanguages = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.listener = (lang) => view.dispatch({ effects: codeLanguageLoaded.of(lang) })
      listeners.add(this.listener)
    }

    destroy() {
      listeners.delete(this.listener)
    }
  }
)
