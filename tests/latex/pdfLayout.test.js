// The PDF pane's page layout (src/renderer/src/components/pdfPreview/layout.js).

import { describe, expect, it } from 'vitest'
import {
  clampZoom,
  layOut,
  MAX_ZOOM,
  MIN_ZOOM,
  PAGE_GAP,
  pagesInView,
  pagesToClear,
  placeOf,
  scrollForPlace,
  scrollToShow
} from '../../src/renderer/src/components/pdfPreview/layout'

const LETTER = { width: 612, height: 792 }

describe('clampZoom', () => {
  it('keeps a zoom within range and turns a bad stored value into 1', () => {
    expect(clampZoom(2)).toBe(2)
    expect(clampZoom('1.5')).toBe(1.5)
    expect(clampZoom(100)).toBe(MAX_ZOOM)
    expect(clampZoom(0.01)).toBe(MIN_ZOOM)
    expect(clampZoom(null)).toBe(1)
    expect(clampZoom('wide')).toBe(1)
    expect(clampZoom(-2)).toBe(1)
  })
})

describe('layOut', () => {
  it('fits the widest page to the pane at zoom 1 and stacks the pages with gaps', () => {
    const layout = layOut([LETTER, LETTER, LETTER], 632, 1)
    const scale = (632 - 2 * PAGE_GAP) / 612
    expect(layout.pages).toHaveLength(3)
    for (const [i, page] of layout.pages.entries()) {
      expect(page.scale).toBeCloseTo(scale)
      expect(page.width).toBeCloseTo(612 * scale)
      expect(page.left).toBeCloseTo(PAGE_GAP)
      expect(page.top).toBeCloseTo(PAGE_GAP + i * (792 * scale + PAGE_GAP))
    }
    expect(layout.height).toBeCloseTo(PAGE_GAP + 3 * (792 * scale + PAGE_GAP))
    expect(layout.width).toBe(632)
  })

  it('centres a narrower page and widens the content when zoomed in', () => {
    const narrow = layOut([LETTER, { width: 306, height: 396 }], 632, 1)
    expect(narrow.pages[1].left).toBeCloseTo((632 - narrow.pages[1].width) / 2)
    const zoomed = layOut([LETTER], 632, 2)
    expect(zoomed.pages[0].width).toBeCloseTo(2 * (632 - 2 * PAGE_GAP))
    expect(zoomed.width).toBeCloseTo(zoomed.pages[0].width + 2 * PAGE_GAP)
  })
})

describe('pagesInView', () => {
  const layout = layOut(Array(10).fill(LETTER), 632, 1)
  const pageHeight = layout.pages[0].height + PAGE_GAP

  it('gives the pages the view shows, and those within the overscan', () => {
    expect(pagesInView(layout, 0, 500, 0)).toEqual([0, 0])
    expect(pagesInView(layout, 3 * pageHeight + 100, 500, 0)).toEqual([3, 3])
    expect(pagesInView(layout, 3 * pageHeight + 100, 500, 1)).toEqual([2, 4])
  })

  it('gives null when no page is near', () => {
    expect(pagesInView(layout, 100 * pageHeight, 500, 0)).toBeNull()
  })
})

describe('placeOf and scrollForPlace', () => {
  it('keep the reader on the same part of the same page across a new layout', () => {
    const before = layOut(Array(5).fill(LETTER), 632, 1)
    const scrollTop = before.pages[2].top + 0.4 * before.pages[2].height
    const place = placeOf(before, scrollTop)
    expect(place.page).toBe(2)
    expect(place.fraction).toBeCloseTo(0.4)
    const after = layOut(Array(5).fill(LETTER), 900, 1.5)
    expect(scrollForPlace(after, place)).toBeCloseTo(after.pages[2].top + 0.4 * after.pages[2].height)
  })

  it('holds the last page when the new document is shorter', () => {
    const short = layOut([LETTER, LETTER], 632, 1)
    expect(scrollForPlace(short, { page: 7, fraction: 0 })).toBeCloseTo(short.pages[1].top)
    expect(scrollForPlace(short, null)).toBe(0)
  })
})

describe('scrollToShow', () => {
  it('leaves the view alone when the rectangle is well inside it', () => {
    expect(scrollToShow({ top: 400, height: 20 }, 100, 800)).toBe(100)
  })

  it('brings a rectangle outside the view to a third of the way down', () => {
    expect(scrollToShow({ top: 5000, height: 20 }, 100, 900)).toBe(5000 - 300)
    expect(scrollToShow({ top: 50, height: 20 }, 1000, 900)).toBe(0)
  })
})

describe('pagesToClear', () => {
  it('keeps the pages in view and the most recently drawn others, up to the limit', () => {
    // Drawn least recently first.
    const drawn = [0, 1, 2, 3, 4, 5]
    expect(pagesToClear(drawn, [4, 5], 4)).toEqual([0, 1])
    expect(pagesToClear(drawn, [0, 1], 3)).toEqual([2, 3, 4])
    expect(pagesToClear(drawn, null, 6)).toEqual([])
  })

  it('never clears a page in view, even past the limit', () => {
    expect(pagesToClear([0, 1, 2, 3], [0, 3], 2)).toEqual([])
  })
})
