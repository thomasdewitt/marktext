// Where the pages of the PDF pane go, which of them to draw, and how to keep
// the reader's place across a rebuild. Pure, so it runs in plain node.
//
// Pages are stacked top to bottom, centred, with a gap between them. Sizes
// here are CSS pixels; a page's `scale` is CSS pixels per PDF point.

/** The gap between pages and around them, in CSS pixels. */
export const PAGE_GAP = 10

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 5

/** A zoom factor kept within the allowed range (a bad stored value becomes 1). */
export const clampZoom = (zoom) => {
  const value = Number(zoom)
  if (!Number.isFinite(value) || value <= 0) return 1
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
}

/**
 * Lay the pages out.
 *
 * At zoom 1 the widest page fills the pane's width (less the gaps); other
 * zooms scale from there.
 *
 * @param {Array<{width: number, height: number}>} sizes Page sizes in PDF points.
 * @param {number} paneWidth The pane's inner width in CSS pixels.
 * @param {number} zoom
 * @returns {{pages: Array<{top, left, width, height, scale}>, height: number, width: number}}
 *   `height` and `width` are the scrolled content's.
 */
export const layOut = (sizes, paneWidth, zoom = 1) => {
  const widest = Math.max(1, ...sizes.map((s) => s.width))
  const scale = (Math.max(50, paneWidth - 2 * PAGE_GAP) / widest) * clampZoom(zoom)
  const contentWidth = Math.max(paneWidth, widest * scale + 2 * PAGE_GAP)
  let top = PAGE_GAP
  const pages = sizes.map((size) => {
    const width = size.width * scale
    const height = size.height * scale
    const page = { top, left: Math.max(PAGE_GAP, (contentWidth - width) / 2), width, height, scale }
    top += height + PAGE_GAP
    return page
  })
  return { pages, height: top, width: contentWidth }
}

/**
 * The pages (0-based indices) that are within `overscan` viewport heights of
 * the visible part, as [first, last], or null when there are none.
 */
export const pagesInView = (layout, scrollTop, viewHeight, overscan = 1) => {
  const top = scrollTop - overscan * viewHeight
  const bottom = scrollTop + viewHeight + overscan * viewHeight
  let first = -1
  let last = -1
  layout.pages.forEach((page, index) => {
    if (page.top + page.height >= top && page.top <= bottom) {
      if (first === -1) first = index
      last = index
    }
  })
  return first === -1 ? null : [first, last]
}

/**
 * The reader's place: the page at the top of the view and how far into it
 * the view starts, as a share of its height.
 * @returns {{page: number, fraction: number} | null} `page` 0-based.
 */
export const placeOf = (layout, scrollTop) => {
  if (!layout.pages.length) return null
  let index = layout.pages.findIndex((page) => page.top + page.height + PAGE_GAP > scrollTop)
  if (index === -1) index = layout.pages.length - 1
  const page = layout.pages[index]
  return { page: index, fraction: (scrollTop - page.top) / page.height }
}

/** The scroll position that shows a place from `placeOf`, in another layout. */
export const scrollForPlace = (layout, place) => {
  if (!place || !layout.pages.length) return 0
  const page = layout.pages[Math.min(place.page, layout.pages.length - 1)]
  return Math.max(0, page.top + place.fraction * page.height)
}

/**
 * The scroll position that brings a rectangle (content coordinates) into view:
 * unchanged when it is already fully visible, else with the rectangle a
 * third of the way down the view.
 */
export const scrollToShow = (rect, scrollTop, viewHeight) => {
  const margin = 0.1 * viewHeight
  if (rect.top >= scrollTop + margin && rect.top + rect.height <= scrollTop + viewHeight - margin) return scrollTop
  return Math.max(0, rect.top - viewHeight / 3)
}

/**
 * Which pages to keep drawn: the ones in view, and of the others the most
 * recently drawn, up to `keep` in all.
 *
 * @param {number[]} drawn Pages drawn now, least recently used first.
 * @param {[number, number] | null} inView From `pagesInView`.
 * @returns {number[]} The drawn pages to clear.
 */
export const pagesToClear = (drawn, inView, keep = 16) => {
  const visible = (page) => inView && page >= inView[0] && page <= inView[1]
  const others = drawn.filter((page) => !visible(page))
  const room = Math.max(0, keep - (drawn.length - others.length))
  return others.slice(0, Math.max(0, others.length - room))
}
