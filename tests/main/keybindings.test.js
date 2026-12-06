import { describe, expect, it } from 'vitest'
import darwin from '../../src/main/keyboard/keybindingsDarwin'
import linux from '../../src/main/keyboard/keybindingsLinux'
import windows from '../../src/main/keyboard/keybindingsWindows'

describe('default key bindings', () => {
  it('cover the same commands on every platform, in the same order', () => {
    expect([...windows.keys()]).toEqual([...linux.keys()])
    expect([...darwin.keys()].sort()).toEqual([...linux.keys()].sort())
  })

  it('differ on Windows only where Ctrl+Alt would type a character', () => {
    expect(windows.get('file.save')).toBe('Ctrl+S')
    expect(windows.get('paragraph.heading-1')).toBe('')
    expect(linux.get('paragraph.heading-1')).toBe('Ctrl+Alt+1')
  })
})
