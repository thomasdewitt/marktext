// The export highlights a code block in any language Prism has, without an
// editor having loaded the language first (Muya's editor used to load it).

import { describe, expect, it } from 'vitest'
import Prism from 'prismjs'

import { loadCodeLanguages } from '@/export/exportHtml'

describe('Export: code languages', () => {
  it('loads the grammar of each code block, nested ones too, and leaves unknown words alone', async () => {
    expect(Prism.languages.python).toBeUndefined()
    expect(Prism.languages.julia).toBeUndefined()
    const markdown = [
      '```python', 'x = 1', '```', '',
      '> ```julia', '> y = 2', '> ```', '',
      '- ```yaml', '  a: 1', '  ```', '',
      '```notalanguage', 'z', '```', '',
      '$$', 'x', '$$', ''
    ].join('\n')
    expect(await loadCodeLanguages(markdown)).toEqual(['python', 'julia', 'yaml', 'notalanguage'])
    expect(Prism.languages.python).toBeDefined()
    expect(Prism.languages.julia).toBeDefined()
    expect(Prism.languages.yaml).toBeDefined()
    expect(Prism.highlight('x = 1', Prism.languages.python, 'python')).toContain('token operator')
  })

  it('reads a grammar that builds on another (C++ on C)', async () => {
    await loadCodeLanguages('```cpp\nint x;\n```\n')
    expect(Prism.languages.cpp).toBeDefined()
    expect(Prism.languages.c).toBeDefined()
  })
})
