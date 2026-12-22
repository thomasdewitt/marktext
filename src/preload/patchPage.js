// Brings the page on show to a newer version of its HTML by changing only what
// differs, so that plots, videos and animations elsewhere in it go on.
//
// The site's scripts add to the page after it loads (tooltips, a contents
// list), so it cannot be compared with the new HTML itself. A copy taken
// before any of them ran, the shadow, stands for the page as it was written:
// the new HTML is compared with that, and each change is made in both. What
// the scripts added is never seen as a difference.
//
// Those scripts read some things once, when the page loads. A change of one
// (`isReadAtLoad`) is not patched in: `patch` answers false having changed
// nothing, and the page has to be loaded again.

const ELEMENT = 1

const HEADING = /^H[1-6]$/
// Not to be looked into: their contents only count when they are made.
const WHOLE = /^(VIDEO|AUDIO|OBJECT|PICTURE|SVG|MATH|IFRAME)$/i
const LOADED_ONCE = /^(SCRIPT|STYLE|LINK|META|BASE|TEMPLATE)$/

// A place the site's scripts, or the browser, take account of only at load:
// code and styles, headings (the list of sections), a footnote's number (its tooltip).
const isReadAtLoad = (node) =>
  node.nodeType === ELEMENT && (LOADED_ONCE.test(node.tagName) || HEADING.test(node.tagName) || node.classList.contains('footnote-ref'))
const holdsReadAtLoad = (node) =>
  isReadAtLoad(node) || (node.nodeType === ELEMENT && [...node.querySelectorAll('*')].some(isReadAtLoad))

// Parsed without scripting, a <noscript> has elements where the page has text.
const isSame = (a, b) => (a.nodeName === 'NOSCRIPT' && b.nodeName === 'NOSCRIPT') || a.isEqualNode(b)

// Beyond this many comparisons, children are paired by position alone.
const MAX_CELLS = 250000

/**
 * How the children `before` become `after`: a list of [old, new] pairs in
 * order, either null (added, removed). Equal children are paired first, then
 * in the runs between them the ones of the same kind.
 */
const align = (before, after) => {
  let start = 0
  while (start < before.length && start < after.length && isSame(before[start], after[start])) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && isSame(before.at(-1 - end), after.at(-1 - end))) end++

  const pairs = before.slice(0, start).map((node, i) => [node, after[i]])
  const olds = before.slice(start, before.length - end)
  const news = after.slice(start, after.length - end)

  // The longest common subsequence of what is left in the middle.
  const [n, m] = [olds.length, news.length]
  const same = []
  if (n * m <= MAX_CELLS) {
    const width = m + 1
    const lengths = new Uint32Array((n + 1) * width)
    const equal = olds.map((old) => news.map((node) => isSame(old, node)))
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lengths[i * width + j] = equal[i][j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1])
      }
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (equal[i][j]) same.push([i++, j++])
      else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i++
      else j++
    }
  }
  let [i, j] = [0, 0]
  for (const [nextI, nextJ] of [...same, [n, m]]) {
    while (i < nextI || j < nextJ) {
      const [old, node] = [i < nextI ? olds[i] : null, j < nextJ ? news[j] : null]
      if (old && node && old.nodeName === node.nodeName) pairs.push([olds[i++], news[j++]])
      else if (old && (!node || nextI - i >= nextJ - j)) pairs.push([olds[i++], null])
      else pairs.push([null, news[j++]])
    }
    if (nextI < n) pairs.push([olds[i++], news[j++]])
  }
  for (let k = end; k > 0; k--) pairs.push([before.at(-k), after.at(-k)])
  return pairs
}

/** What makes `page` (a document whose scripts have not run yet) follow newer versions of its HTML. */
export const pagePatcher = (page) => {
  const live = new WeakMap() // node of the shadow → node of the page
  const link = (shadow, node) => {
    live.set(shadow, node)
    for (let i = 0; i < shadow.childNodes.length; i++) link(shadow.childNodes[i], node.childNodes[i])
  }
  const shadowRoot = page.documentElement.cloneNode(true)
  link(shadowRoot, page.documentElement)

  // The steps from the shadow to `next`, as functions, or null when they
  // cannot be made in this page. Nothing is changed while they are found.
  const plan = (shadow, next, steps) => {
    if (isSame(shadow, next)) return true
    const node = live.get(shadow)
    if (!node || !node.isConnected || isReadAtLoad(shadow)) return false

    if (shadow.nodeType !== ELEMENT) {
      steps.push(() => {
        shadow.nodeValue = next.nodeValue
        node.nodeValue = next.nodeValue
      })
      return true
    }

    for (const { name } of [...shadow.attributes]) {
      if (next.hasAttribute(name)) continue
      steps.push(() => [shadow, node].forEach((element) => element.removeAttribute(name)))
    }
    for (const { name, value } of [...next.attributes]) {
      if (shadow.getAttribute(name) === value) continue
      steps.push(() => [shadow, node].forEach((element) => element.setAttribute(name, value)))
    }

    let last = null // the shadow's child before the place reached
    let isInPlace = true // whether that child's node is where the page's HTML has it
    for (const [old, child] of align([...shadow.childNodes], [...next.childNodes])) {
      if (old && child && !(WHOLE.test(old.nodeName) && !isSame(old, child) && old.innerHTML !== child.innerHTML)) {
        if (!plan(old, child, steps)) return false
        last = old
        isInPlace = live.get(old)?.parentNode === node
        continue
      }
      if (old) {
        // Moved by a script, it is no longer where the page's HTML has it.
        const gone = live.get(old)
        if (holdsReadAtLoad(old) || !gone || gone.parentNode !== node) return false
        steps.push(() => {
          old.remove()
          gone.remove()
        })
      }
      if (child) {
        if (holdsReadAtLoad(child)) return false
        if (!isInPlace) return false
        const before = last && live.get(last)
        const [twin, made] = [page.importNode(child, true), page.importNode(child, true)]
        link(twin, made)
        const after = last
        steps.push(() => {
          if (after) after.after(twin)
          else shadow.prepend(twin)
          if (before) before.after(made)
          else node.prepend(made)
        })
        last = twin // there by the time the next step is made
      }
    }
    return true
  }

  // The site's tooltips hold a copy of their footnote (footnotes.js), which may have changed.
  const refreshTooltips = () => {
    for (const tip of page.querySelectorAll('a.footnote-ref > .footnote-tooltip')) {
      const note = page.getElementById((tip.parentElement.getAttribute('href') || '').slice(1))
      if (!note) continue
      const copy = note.cloneNode(true)
      for (const back of copy.querySelectorAll('a.footnote-back')) back.remove()
      const html = copy.innerHTML.trim()
      if (note.tagName === 'LI' && tip.innerHTML !== html) tip.innerHTML = html
    }
  }

  /** Make the page say what `html` says. False, with nothing changed, when it has to be loaded again. */
  const patch = (html) => {
    const next = new DOMParser().parseFromString(html, 'text/html').documentElement
    const steps = []
    if (!plan(shadowRoot, next, steps)) return false
    for (const step of steps) step()
    if (steps.length) refreshTooltips()
    return true
  }

  return { patch }
}
