// Key bindings for Windows: those for Linux, except where Windows needs others.

// NOTE: Avoid `Ctrl+Alt` and `AltGr` shortcuts on Windows because these are used to produce alternative characters.
//       Unlike Linux, `Ctrl+Alt` is an alias to `AltGr` on Windows and will produce alternative characters too.
//       We'll should try bind no keys to `Alt` "modifiers" because there are only a few key bindings available.

import keybindingsLinux from './keybindingsLinux'

export default new Map([
  ...keybindingsLinux,
  ['file.print', 'Ctrl+P'],
  ['edit.duplicate', 'Ctrl+Alt+D'],
  // NOTE: We cannot set a default value for heading size because `Ctrl+Alt` is an alias
  //       to `AltGr` on Windows and `Ctrl+Shift+1` is mapped to the underlying character.
  ['paragraph.heading-1', ''],
  ['paragraph.heading-2', ''],
  ['paragraph.heading-3', ''],
  ['paragraph.heading-4', ''],
  ['paragraph.heading-5', ''],
  ['paragraph.heading-6', ''],
  ['paragraph.math-formula', 'Ctrl+Alt+N'],
  ['paragraph.task-list', 'Ctrl+Alt+X'],
  ['paragraph.loose-list-item', 'Ctrl+Alt+L'],
  ['paragraph.horizontal-line', 'Ctrl+Shift+U'],
  ['paragraph.front-matter', 'Ctrl+Alt+Y'],
  ['format.inline-code', 'Ctrl+`']
])
