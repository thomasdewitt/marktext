import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/renderer/src/bus', () => ({ default: { emit: vi.fn() } }))
vi.mock('../../src/renderer/src/i18n', () => ({ t: (key) => key }))
vi.mock('../../src/renderer/src/commands/descriptions', () => ({ default: () => 'quick open' }))
vi.mock('@/util', () => ({ delay: () => Promise.resolve() }))

import QuickOpenCommand from '../../src/renderer/src/commands/quickOpen'

const file = (pathname) => ({ pathname, isDocument: true })
const projectTree = {
  pathname: '/notes',
  files: [file('/notes/journal.md'), file('/notes/log.md')],
  folders: [
    { files: [file('/notes/paper/main.tex'), file('/notes/paper/log appendix.md')], folders: [] },
    { files: [file('/notes/main-ideas/other.md')], folders: [] }
  ]
}
const tab = (id, pathname) => ({ id, pathname })
const command = async (tabs, tree, front = tabs[0]) => {
  const quickOpen = new QuickOpenCommand({ editor: { tabs, currentFile: front || {} }, project: { projectTree: tree } })
  await quickOpen.run()
  return quickOpen
}
const shown = (list) => list.map((entry) => entry.description)

describe('Quick Open', () => {
  beforeEach(() => {
    global.window = {
      path,
      fileUtils: { isChildOfDirectory: (dir, child) => child.startsWith(`${dir}/`) }
    }
  })

  it('works with a file open and no folder', async () => {
    const quickOpen = await command([tab('a', '/else/a.md')], null)
    expect(shown(quickOpen.subcommands)).toEqual(['/else/a.md'])
    expect(shown(quickOpen.search('a.md'))).toEqual(['/else/a.md'])
  })

  it('finds LaTeX files, and a file name before a folder name', async () => {
    const quickOpen = await command([], projectTree)
    expect(shown(quickOpen.search('main'))).toEqual(['paper/main.tex', 'main-ideas/other.md'])
  })

  it('takes words in any order and part of a path', async () => {
    const quickOpen = await command([], projectTree)
    expect(shown(quickOpen.search('log paper'))).toEqual(['paper/log appendix.md'])
    expect(shown(quickOpen.search('paper/ma'))).toEqual(['paper/main.tex'])
  })

  it('lists the open tabs first, the one in front last, and untitled ones not at all', async () => {
    const tabs = [tab('a', '/notes/log.md'), tab('b', ''), tab('c', '/notes/journal.md')]
    const quickOpen = await command(tabs, projectTree)
    expect(shown(quickOpen.search(''))).toEqual(['journal.md', 'log.md'])
  })

  it('is not opened with nothing to choose from', async () => {
    await expect(command([], null)).rejects.toThrow()
  })
})
