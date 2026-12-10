# Checking the `new-editor` branch on macOS

The branch was built and tested on Fedora only. This is what to run on the Mac, and what can only be checked by hand there.

## Run

```bash
git fetch && git checkout new-editor && npm ci
npm test
npm run build && npm start
```

The end-to-end suite (`npm run test:e2e`) opens windows on macOS (there is no headless mode there) and uses the clipboard: ask Thomas before running it. If `native-keymap` fails to compile, see "Building and installing" in `CLAUDE.md`.

## By hand

1. **TeX from a Dock launch.** Start the installed app from the Dock or Finder, not a terminal. Open a `.tex`: the PDF should build (latexmk from `/Library/TeX/texbin`). Then one with an EPS figure (gs and epstopdf, often in `/opt/homebrew/bin`).
2. **Nothing but the PDF.** After builds, the writing folder holds the `.tex`, its `.pdf`, and nothing new, with an EPS figure too. The build files are in `~/Library/Caches/marktext/latex`.
3. **Preview window in front.** Move the preview to its own window and click in it. Cmd+S saves the document; Cmd+B and the other format items act on the editor; Cmd+W closes the preview window and no tab; the show/hide preview shortcut still works.
4. **Preview window frame.** The traffic lights do not cover the title strip's contents; the strip drags the window; detaching while the editor is full screen opens somewhere sensible.
5. **Sync clicks.** Cmd+click in the PDF (docked, and detached on a second display) puts the caret at that character and brings the editor forward. Cmd+click in the text shows the place in the preview. Ctrl+click only opens the context menu. A trackpad pinch zooms the PDF. Check the PDF is sharp on a Retina display.
6. **Code font.** LaTeX source bands, `\texttt` and source mode are in Menlo (or DejaVu Sans Mono if installed), not Courier.
7. **Word keys.** Option+Left/Right cross a bold word in one press; Option+Backspace after a bold word deletes the word and leaves no stray `**`; Cmd+Backspace still deletes to the line start.
8. **Accented and differently-cased names.** A file named in Finder with an accent, `\input` by typing the name: an error jump or a PDF click into it uses the open tab and does not open a second one. Same for `\input{Chapter}` when the file is `chapter.tex`.
9. **Quitting.** Cmd+Q during a long build, then `pgrep -l pdflatex` shows nothing. Closing the last window (the app stays running) lets a running build finish, so that a save followed by Cmd+W still writes the PDF.
10. **Sienna Light and Sienna Dark**, and the thin scrollbar, look right; switching System Settings › Appearance changes every open window, the preview window too.
