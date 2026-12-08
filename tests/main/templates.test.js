import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TEMPLATES, findTemplate, templatePath } from '../../src/common/templates'

const referee = findTemplate('referee-report')

describe('templates', () => {
  it('each is a file shipped in static/templates with its own extension', () => {
    for (const template of TEMPLATES) {
      const file = path.join(__dirname, '../../static/templates', template.file)
      expect(fs.existsSync(file), file).toBe(true)
      expect(template.file.endsWith(template.extension)).toBe(true)
      expect(template.filename.endsWith(template.extension)).toBe(true)
    }
  })

  it('an unknown id finds nothing', () => {
    expect(findTemplate('no-such-template')).toBe(null)
  })

  it('the new file always ends in the template extension', () => {
    expect(templatePath('/a/review.tex', referee)).toBe('/a/review.tex')
    expect(templatePath('/a/review.TEX', referee)).toBe('/a/review.TEX')
    expect(templatePath('/a/review', referee)).toBe('/a/review.tex')
    expect(templatePath('/a/review.md', referee)).toBe('/a/review.tex')
    expect(templatePath('/a/review.markdown', referee)).toBe('/a/review.tex')
    expect(templatePath('/a/review.v2', referee)).toBe('/a/review.v2.tex')
    expect(templatePath('/a.md/review', referee)).toBe('/a.md/review.tex')
  })
})
