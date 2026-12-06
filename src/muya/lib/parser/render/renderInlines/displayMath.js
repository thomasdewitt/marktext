import katex from 'katex'
import 'katex/dist/contrib/mhchem.min.js'
import { CLASS_OR_ID } from '../../../config'
import { resolveEquation } from '../../../utils/eqLabels'
import { htmlToVNode } from '../snabbdom'

import 'katex/dist/katex.min.css'

// Math in a paragraph: `$...$`, or `$$...$$` on one line (KaTeX display mode). The source
// between the markers, and the formula rendered after it.
export function renderMath (h, cursor, block, token, outerClass, displayMode) {
  const className = this.getClassName(outerClass, block, token, cursor)
  const display = displayMode ? `.${CLASS_OR_ID.AG_DISPLAY_MATH}` : ''
  const mathSelector = className === CLASS_OR_ID.AG_HIDE
    ? `span.${className}.${CLASS_OR_ID.AG_MATH}${display}`
    : `span.${CLASS_OR_ID.AG_MATH}${display}`

  const { start, end } = token.range
  const { marker } = token

  const startMarker = this.highlight(h, block, start, start + marker.length, token)
  const endMarker = this.highlight(h, block, end - marker.length, end, token)
  const content = this.highlight(h, block, start + marker.length, end - marker.length, token)

  const { content: math, type } = token
  const { loadMathMap } = this

  // Resolve \label / \eqref / \ref before KaTeX sees the source; the resolved text is part
  // of the cache key, so a change of number renders again. \tag is illegal in inline math,
  // so no tag is put in there.
  const resolvedMath = resolveEquation(math, this.eqLabels, { injectTag: displayMode })
  const key = `${resolvedMath}_${type}`
  let mathVnode = null
  let previewSelector = `span.${CLASS_OR_ID.AG_MATH_RENDER}`
  if (loadMathMap.has(key)) {
    mathVnode = loadMathMap.get(key)
  } else {
    try {
      mathVnode = htmlToVNode(katex.renderToString(resolvedMath, { displayMode }))
      loadMathMap.set(key, mathVnode)
    } catch (err) {
      mathVnode = '< Invalid Mathematical Formula >'
      previewSelector += `.${CLASS_OR_ID.AG_MATH_ERROR}`
    }
  }

  const markerSelector = `span.${className}.${CLASS_OR_ID.AG_MATH_MARKER}`
  const source = h(`span.${CLASS_OR_ID.AG_INLINE_RULE}.${CLASS_OR_ID.AG_MATH_TEXT}`, {
    attrs: { spellcheck: 'false' }
  }, content)
  const preview = h(previewSelector, { attrs: { contenteditable: 'false' } }, mathVnode)
  // Display math has its closing marker before the preview, so that the preview of a
  // formula being edited can be a block under the whole source.
  return displayMode
    ? [h(markerSelector, startMarker), h(mathSelector, [source, h(markerSelector, endMarker), preview])]
    : [h(markerSelector, startMarker), h(mathSelector, [source, preview]), h(markerSelector, endMarker)]
}

export default function displayMath (h, cursor, block, token, outerClass) {
  return renderMath.call(this, h, cursor, block, token, outerClass, true)
}
