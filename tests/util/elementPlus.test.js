import fs from 'node:fs'
import path from 'node:path'
import { createApp } from 'vue'
import { expect, it } from 'vitest'
import elementPlus from '@/elementPlus'

// One left out would not fail the build: its tag would just show nothing.
it('every Element Plus tag in a template is registered', () => {
  const root = path.resolve(__dirname, '../../src/renderer/src')
  const tags = new Set()
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.vue')) continue
    for (const [, tag] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/<(el-[a-z-]+)/g)) tags.add(tag)
  }
  expect(tags.size).toBeGreaterThan(10)

  const app = createApp({})
  app.use(elementPlus)
  const nameOf = (tag) => tag.replace(/(^|-)(\w)/g, (_, _dash, letter) => letter.toUpperCase())
  expect([...tags].filter((tag) => !app.component(nameOf(tag)))).toEqual([])
})
