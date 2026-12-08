import { describe, expect, it } from 'vitest'
import marked from '../../src/common/marked'

const mathRenderer = (math, displayMode) => `<span class="m" data-display="${displayMode}">${math}</span>`
const figure = (caption) =>
  `<figure class="plot">\n<iframe src="plot.html" width="800" height="440"></iframe>\n<figcaption>${caption}</figcaption>\n</figure>\n`

describe('marked figure captions', () => {
  it('renders math and code in a figcaption', () => {
    const html = marked(figure('The angle $\\Theta$, drawn by `behold`.'), { mathRenderer })

    expect(html).toContain('<figcaption>The angle <span class="m" data-display="false">\\Theta</span>, drawn by <code>behold</code>.</figcaption>')
  })

  it('renders emphasis and links, and keeps HTML already in the caption', () => {
    const html = marked(figure('*Left*: see [the post](../x/) and <em>this</em>.'))

    expect(html).toContain('<figcaption><em>Left</em>: see <a href="../x/">the post</a> and <em>this</em>.</figcaption>')
  })

  it('leaves the rest of the block as written', () => {
    const html = marked(figure('$x$'), { mathRenderer })

    expect(html).toContain('<figure class="plot">\n<iframe src="plot.html" width="800" height="440"></iframe>\n<figcaption>')
    expect(html).toContain('</figcaption>\n</figure>')
  })

  it('renders every caption in a block, attributes and all', () => {
    const md = '<div>\n<figure><figcaption class="a">`one`</figcaption></figure>\n<figure><figcaption>`two`</figcaption></figure>\n</div>\n'
    const html = marked(md)

    expect(html).toContain('<figcaption class="a"><code>one</code></figcaption>')
    expect(html).toContain('<figcaption><code>two</code></figcaption>')
  })

  it('does not touch math or code elsewhere in an HTML block', () => {
    const html = marked('<div class="note">\nCosts $5 or `x`.\n</div>\n', { mathRenderer })

    expect(html).toContain('Costs $5 or `x`.')
  })
})
