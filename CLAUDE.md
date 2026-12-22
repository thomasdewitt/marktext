# MarkText (Thomas's fork): notes for whoever works on it

Thomas's one writing tool: Markdown (research journal, math-heavy blog posts) and LaTeX (papers, with the PDF beside the source). Upstream is dormant, so this fork is the only line of development. He runs it on macOS (Apple Silicon) and Fedora.

## Layout

- `src/renderer/src/editor/`: the editor, one CodeMirror 6 view for every kind of file. The buffer is the file, byte for byte: nothing is parsed into a tree and written back, so a save writes what was typed. The formatted look is decorations over the source, made by a language layer in `languages/` (`markdown/`, `latex/`; `languages/index.js` lists what a layer provides). `theme.js` holds the classes both layers use.
- `src/renderer/src/`: the app around the editor (Vue 3, Pinia stores in `store/`). `store/editor.js` holds the open tabs; what happens to a tab's document is in `store/documents/`, by subject (saving, changes on disk, the blog page, the PDF). `components/editorWithTabs/textEditor.vue` mounts the editor and connects it to tabs, menus, search and the preview. The sidebar is `components/sideBar/`: `navigator.vue` draws one tree of folders, files and headings from the pure model in `navigatorModel.js`. `components/preview/` is the output view of a document (the PDF of a `.tex`, the page of a blog post): hidden, docked, or in its own window. `components/diff/` is the comparison with a committed version, in the docked preview's place.
- `src/main/`: Electron main process (windows, menus, file watcher, saving). `filesystem/saveDocuments.js` writes, renames and moves documents and asks about unsaved ones. `latex/` builds a `.tex` with latexmk into a cache folder (`~/.cache/marktext/latex`, macOS `~/Library/Caches/marktext/latex`) and answers SyncTeX questions; `preview/` is the preview window. `git/` reads a document's committed versions (it never writes to a repository).
- `src/common/`: code with no Electron in it, used by main, renderer and tests: `latex/syncMatch.js` and `blogSync/` (which character of the source a click in the output means, and the reverse), `marked/` (the Markdown-to-HTML parser the export uses).
- `src/renderer/src/export/`: HTML and PDF export, and the blog page written beside a paired note.
- `static/locales/*.json`: translations, shared by main and renderer. The `.min.json` files are generated (`npm run minify-locales`) and not tracked.
- `docs/dev/NEW_EDITOR.md`: the design of the editor, the builds and the sync, with the reasons.

## Testing

Two suites, and a change to behaviour should come with a test in one of them.

```bash
npm test                    # unit tests (vitest, plain node with hand-stubbed DOM globals)
npm run build && npm run test:e2e           # end-to-end: drives the real app
npm run test:e2e -- navigator               # only specs whose file name contains "navigator"
MT_E2E_SHOTS=/tmp/shots npm run test:e2e    # also keep the screenshots specs take
MT_E2E_HEADLESS=1 npm run test:e2e          # Linux: no windows on the screen
```

`tests/e2e/specs/fuzz-actions.helpers.mjs` does random but seeded editing in the real app (typing, keys, clicks, cut and paste, menu formats and paragraph types, undo, redo) and checks after each step and at the end: no renderer error, the tab holds what the editor holds, undo all and redo all, and the saved file reads the same once reopened. A failure names a seed that replays it: `MT_FUZZ_SEED=17` replays one session; `MT_FUZZ_SESSIONS=200` runs more than the default 48. The sessions are shared out among the four `fuzz-actions-N.spec.mjs` files so they run side by side.

`npm run test:sync-accuracy` grades PDF-to-source and source-to-PDF sync on real documents. It builds copies in a scratch folder: never build in Thomas's own folders.

The end-to-end suite (`tests/e2e/`) launches the built app through Playwright's Electron driver with a throwaway copy of `sample-notes/` and its own user-data directory, so it can type, click, hover and drag in the real editor and read back the markdown a save would write. It runs the code in `out/`, so rebuild after editing `src/`. The throwaway workspace and user-data directories are deleted when each app closes (`MT_E2E_KEEP=1` keeps them). On Linux, `MT_E2E_HEADLESS=1` runs it on Chromium's headless display, with no windows on the screen and no Xvfb needed; use it whenever Thomas may be at the machine (he has asked not to have test windows pop up unannounced). Without it, and without a display, the suite wraps itself in `xvfb-run`. Spec files run side by side, one app window each (4 at once on an 8 GB machine; `MT_E2E_JOBS=1` for one at a time). `tests/e2e/harness.mjs` is short; read it before writing a spec.

Things that have cost time in specs:

- `t.editor()` is a Playwright locator, not the text; `t.markdown()` is the text. Never hand a locator or a page to `assert`: node's diff of one allocates without end (it took 123 GB and the machine with it on 2026-12-06). On Linux, run the suite under a memory cap: `systemd-run --user --scope -p MemoryMax=16G -p MemorySwapMax=0 npm run test:e2e`.
- Wait with `t.settle()` (the page has stopped changing: no DOM mutation, scroll or markdown change) or `until(check)`, not a fixed sleep. `settle` cannot see a timer that has not fired yet, such as a float shown after a hover delay: wait for that by its selector.

- Playwright's `keyboard.press('Control+z')` and other accelerators do not reach the app's menu shortcuts. Send them with `webContents.sendInputEvent`, or send what the menu item sends (`webContents.send('mt::editor-edit-action', 'undo')`); see `tests/e2e/specs/inline.helpers.mjs` and `shell.spec.mjs`.
- A composition (`Input.imeSetComposition`) is committed when its window loses the focus, so on macOS, where each app that starts takes the focus, a composing test can now and then find its text twice. Run that spec alone before looking for a bug.
- Links and files a test opens outside the app are caught by the harness (`mtOutside`, in the main process and in the window), so that no browser opens. Never run the built app from a script without it.
- After a click that opens or switches a file, the editor takes the keyboard focus a moment later. Wait for it before typing into anything else.
- Auto save is on unless the spec's `preferences` say `autoSave: false`: text typed is on disk, and in the page and the PDF beside the document, half a second later.
- The file watcher reports a change of an open file about a tenth of a second late (it waits for writes to settle), one in the sidebar about half a second.
- A dialog, the palette included, is on the page before its field has the focus. Wait for the focus, not for the field, before typing.

## Rules the code relies on

- **When a tab is saved.** Everything that changes what a save would write goes through `markUnsaved` (`store/documents/saving.js`), which raises the tab's `revision`. A save carries the revision it was made from, and only its answer, `mt::tab-saved`, sets `isSaved`, when the revision is still the tab's. Apart from a document just read from disk, nothing else sets it true: the mark decides whether closing asks, so a wrong one loses text silently.
- **Closing.** Every tab goes through `CLOSE_TABS`, which drops all that is kept for one (timers, the page's unsaved text, the watch on its file). Anything new kept by tab id is dropped there too.
- **What a file held.** Each window remembers what it last read from or wrote to each open file (`filesystem/knownContent.js`). A change event whose file still holds that is no news; anything else is told, however soon after a save. A save over a change the window has not been told of is not made: the tab is told. Changes of both sides on different lines are merged (`util/mergeText.js`; the text last known is the common beginning) and saved. Changes on the same or neighbouring lines are asked about, saving again goes ahead, and auto save waits while that notice stands. A save also carries the last report the tab has heard (`diskReport`), so one that crosses with the news of a change is not made.
- **What follows the disk.** A paired page is written again when its note changes on disk, as after a save (`BLOG_POST_FOLLOW_DISK`). A PDF is built again when any file its last build read changes, or one it missed arrives (`latex/inputs.js`, from latexmk's own record); a file open in a tab gets there by its tab instead.
- **The page stays loaded.** A new version of a blog page is put into the open page by changing only what differs (`src/preload/patchPage.js`), so that plots and animations go on. What the site's scripts read once at load (headings, a new footnote's number, scripts, styles) still loads it again; a script added to the site that reads something else belongs in `isReadAtLoad`. The export must give the same text the same HTML every time, ids included.
- **The comparison** (`editor/compare.js`) only decorates: the tints, gaps and shown marks live in a compartment of the editor's state that `snapshot()` empties, so no tab is put away with them. `editor/frontEditor.js` says which editor and layer are in front.
- **Writing.** The main process's writes of one file, and its renames of it (title bar, Move To), happen in the order asked for (`filesystem/inTurn.js`). A rename in the sidebar is made by the renderer, which then tells the main process (`mt::window-tab-moved`). `writeMarkdownFile` writes exactly the path it is given; whoever picks a new file's name gives it its extension.

## Building and installing

`./build-and-install.sh` builds for the machine it runs on and installs the result (`/opt/MarkText` on Linux, `/Applications/MarkText.app` on macOS).

- Fedora: rpm packaging does not work (electron-builder's bundled fpm is too old for rpm 6), so the script installs the unpacked build. It needs the X11 development headers for `native-keymap`, the one native module (`libX11-devel libxkbfile-devel`).
- macOS: `native-keymap` needs C++20; if it fails to compile, add `'cflags_cc': ['-std=c++20']` and the matching `xcode_settings` to `node_modules/native-keymap/binding.gyp` and run `npm run rebuild-native`. The Developer ID certificate has expired, so the script signs ad hoc; without a signature Apple Silicon reports the app as damaged.
- `npm start` runs the built app without packaging it; `npm run dev` runs it with hot reload.

Use `npm ci`, not `npm install`, so the lockfile's exact versions are what gets installed. Add a dependency only at an exact version that has been out for a while.

## Decisions that look like bugs but are not

- The editor never rewrites text it was not asked to change: no table padding, no list renumbering, no joining of lists, no repair of a half-deleted pair of marks, no trailing-newline fixing.
- Multi-line things are shown as their source and never rendered in the editor: display math, tables, code fences, HTML, LaTeX environments and the preamble. Inline things are rendered where they sit, and show their source while the caret is in them.
- Format marks (`**`, `\emph{`, a heading's `#` or `\section{`) are hidden unless the caret or a selection end is in or beside their span; a link's address shows only when the caret is at it. A rendered formula follows the same rule, so a selection passing over one leaves it rendered. `\cite`, `\ref` and `\label` always show their command.
- A click does not show the marks at once: they wait for the first key, a mouse move, or half a second, so that the second click of a double click lands on the same word.
- Word keys (Ctrl or Option with arrows, Backspace, Delete) treat hidden marks as part of the word beside them, and a deletion removes a span's marks only when all of its text goes too.
- Enter in a Markdown paragraph starts a new paragraph (a blank line); Shift+Enter is a single line break. Inside a format, Enter closes it and opens it again on the next paragraph.
- Paste is plain text.
- Dragging an image file in inserts a reference to its existing path; nothing is copied or embedded.
- `{`, `[`, `(` and `$` pair while typing, `_` only in Markdown, quotes never.
- LaTeX builds leave nothing in the writing folder except the `.pdf`, and that only from an error-free build of the saved text. A mistake BibTeX reports (a repeated entry) is shown as an error at its line of the `.bib` but does not hold the `.pdf` back. The PDF pane follows unsaved typing; a half-typed error keeps the last good page on show, also when auto save has saved it; Ctrl+S shows it.
- A LaTeX build with newer text waiting is stopped after 10 seconds, or three times what the document's last build took (half a macro that loops must not hold up the fix). An `-eps-converted-to.pdf` that pdfTeX writes beside an EPS figure is removed after each build, so EPS figures are converted every time; one that was already in the folder before the document's first build is the writer's and is kept.
- A file without a byte order mark whose bytes are not valid UTF-8 is read as Latin-1 and saved the same way, so its bytes come back as they were (older papers with inputenc's `latin1`). Nothing announces it.
- After a file is reloaded from disk, undo goes on to the last thing typed; it does not bring back the text from before the reload.
- Cmd/Ctrl+click in the text shows that place in the preview, and in the preview puts the caret at that character.
- A window opened for a file starts with the sidebar closed; opened for nothing or for a folder, open.
- Only its × closes the find bar: Escape, a click in the text and a change of tab leave it open, and the tab in front shows the matches.
- A saved tab whose file changes on disk reloads without asking, in the background too.
- In the comparison, markup that changed shows its marks on both sides, and the caret's line can have a small unhatched gap beside it: its marks can make it a row longer than its twin.
- New untitled notes get `M-D-YY` filenames; dated notes sort newest first.
- `<iframe>` survives sanitization in exports, for interactive plots in blog posts.
