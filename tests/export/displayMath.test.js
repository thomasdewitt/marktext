// $$x$$ on one line inside a paragraph: an export renders it as display math.

import { describe, expect, it } from 'vitest'
import marked from 'common/marked'

describe('single-line display math $$...$$', () => {
  describe('marked (HTML export/preview path)', () => {
    it('renders $$...$$ through mathRenderer with displayMode true', () => {
      const calls = []
      marked('some text $$E=mc^2$$ more', {
        mathRenderer: (math, displayMode) => {
          calls.push([math, displayMode])
          return `<math display="${displayMode}">${math}</math>`
        }
      })
      expect(calls).toContainEqual(['E=mc^2', true])
    })

    it('still renders $...$ with displayMode false', () => {
      const calls = []
      marked('inline $x$ math', {
        mathRenderer: (math, displayMode) => {
          calls.push([math, displayMode])
          return math
        }
      })
      expect(calls).toContainEqual(['x', false])
    })

    it('multi-line $$ blocks still render as multiplemath with displayMode true', () => {
      const calls = []
      marked('$$\nx = y\n$$', {
        mathRenderer: (math, displayMode) => {
          calls.push([math, displayMode])
          return math
        }
      })
      expect(calls).toContainEqual(['x = y', true])
    })
  })
})
