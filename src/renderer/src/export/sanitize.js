// Sanitizing the HTML an export writes (DOMPurify), iframes allowed.

import DOMPurify from 'dompurify'
import { escapeHTML } from '@/util/html'

// MarkText is a single-user editor over content the user authored
// themselves, so the worst case is the user embedding a hostile iframe
// in their own document. The convenience of embedding interactive plots
// (Plotly, Bokeh, ...) outweighs that risk here, so iframe is allowed.
const IFRAME_TAGS = ['iframe']
// DOMPurify allows `src`/`width`/`height` on whitelisted iframes by default
// but strips iframe-specific attributes — re-add the ones we'd actually use.
// `data-max-height` is the one data attribute let through (ALLOW_DATA_ATTR is
// off): the site's embed-resize.js reads it as the cap on an iframe that
// sizes itself to its content. Without it a capped embed grows to full height.
const IFRAME_ATTRS = ['frameborder', 'allow', 'allowfullscreen', 'sandbox', 'referrerpolicy', 'loading', 'data-max-height']

export const EXPORT_DOMPURIFY_CONFIG = Object.freeze({
  FORBID_ATTR: ['contenteditable'],
  ALLOW_DATA_ATTR: false,
  ADD_ATTR: ['data-align', ...IFRAME_ATTRS],
  ADD_TAGS: IFRAME_TAGS,
  USE_PROFILES: {
    html: true,
    svg: true,
    svgFilters: true,
    mathMl: false
  },
  RETURN_TRUSTED_TYPE: false,
  // Allow "file" protocol to export images on Windows (#1997).
  ALLOWED_URI_REGEXP:
    /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|cid|xmpp|file):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i // eslint-disable-line no-useless-escape
})

// The text of <style>, <script> and <title> elements shows as text.
export const escapeInBlockHtml = (html) =>
  html.replace(/(<(style|script|title)[^<>]*>)([\s\S]*?)(<\/\2>)/g, (m, p1, p2, p3, p4) => `${escapeHTML(p1)}${p3}${escapeHTML(p4)}`)

/**
 * `html` sanitized with `purifyOptions`; with `disableHtml`, every tag in it
 * is shown as text.
 */
export const sanitize = (html, purifyOptions, disableHtml) =>
  DOMPurify.sanitize(disableHtml ? escapeHTML(html) : escapeInBlockHtml(html), purifyOptions)
