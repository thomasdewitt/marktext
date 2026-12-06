# The new editor: design, contract, and who is building what

Started 2026-12-06 on branch `new-editor`. This file is the shared reference
for the sessions working on it. When the work lands, what is still true here
moves into `CLAUDE.md` and the rest is deleted.

## What Thomas asked for

MarkText becomes his one writing tool: Markdown (journal, blog posts) and
LaTeX (papers). In his words, 2026-12-06:

- The editing style: *"what you see is what you get most of the time, but not
  for the more complicated things"*. Body text in a reading font; small inline
  things rendered (*"inline equations like full stop can be what you see is
  what you get"*); multi-line equations, tables, figures and HTML as plain
  source, because *"when you're trying to edit an equation, it just jumps
  around so much"*.
- PDF and editor in step: *"command click in the PDF puts the cursor exactly
  where it should be ... not just it puts it in the right paragraph, but it
  puts it like between the two characters that you actually clicked on"*, the
  PDF *"reloading all the time so that it's up to date"*, and the same from
  the editor to the PDF.
- No build files in the writing folder: *"All of these things, I get they're
  needed, but they should not be clouding up my writing folder."* One `.tex`
  in, one `.pdf` out, like `.md` and `.html` for blog posts.
- The output view belongs to its document: hidden, docked beside the editor,
  or in its own window. It is never a tab of its own.
- *"clean, straightforward, fast, exactly what I need and nothing else"*, and
  faster than VS Code to open and to type in.
- *"making one better editor would be more initial work, but would in the long
  run be the move."*

## Decisions

1. **One editor core on CodeMirror 6, for both Markdown and LaTeX.** The
   buffer is the file, byte for byte. Nothing is parsed into a tree and
   written back out, so the editor cannot change text the user did not touch.
   The "rendered" look is CodeMirror decorations over the source.
2. **Muya's editing engine is retired** (`src/muya/lib/contentState`,
   `parser/render`, `eventHandler`, `ui`) once the Markdown layer covers what
   Thomas uses. Until then it keeps working and `trunk` stays installable.
   Muya's export code (the `marked` fork, `exportHtml`, `blogPostTemplate`)
   stays: it works on the markdown text, not on the block tree.
3. **LaTeX builds run through latexmk into a cache folder** (done, see
   `src/main/latex/`). The PDF beside the `.tex` is the last error-free build;
   the preview shows the build folder's PDF, errors or not.
4. **Sync is two stages.** SyncTeX gives a line and no column (pdfTeX records
   none), and Thomas writes a paragraph per line, so SyncTeX alone is
   paragraph-accurate. The second stage matches the clicked word and its
   neighbours against the source text near that line, the way
   `components/blogPreview/textMatch.js` does for blog pages. Matching against
   the live buffer also absorbs edits made since the last build.

## Layout and owners

| Area | Files | Owner |
| --- | --- | --- |
| Build service | `src/main/latex/{build,buildDir,project,log}.js` | lead (done) |
| Editor core | `src/renderer/src/editor/{index,theme}.js` | lead |
| App integration: `.tex` tabs, save, build on save, toolbar, pane host (hidden / docked / own window), IPC | `src/renderer/src/components/editorWithTabs/`, `src/main/` | lead |
| LaTeX language layer | `src/renderer/src/editor/languages/latex/`, `src/renderer/src/editor/widgets/` | collaborator A |
| PDF pane and sync | `src/renderer/src/components/pdfPreview/`, `src/common/latex/`, `src/main/latex/synctex.js`, `tests/latex/` | collaborator B |
| Markdown language layer | `src/renderer/src/editor/languages/markdown/` | after the LaTeX layer |

Stay inside your own files. If you need a change in someone else's, ask the
lead session rather than making it.

## Contract

### Positions

```
Source position   { file, line, column }   file absolute; line 1-based;
                                           column 0-based, in UTF-16 units
PDF position      { page, x, y }           page 1-based; x, y in PDF points
                                           from the page's top-left corner
                                           (what `synctex edit -o` takes)
PDF box           { page, x, y, width, height }
Click context     { word, offset, before, after }
                                           `word` as the PDF shows it, `offset`
                                           the index in it of the character
                                           boundary nearest the click, `before`
                                           and `after` up to 6 neighbouring
                                           words each, in reading order
```

### Editor core (lead) — `src/renderer/src/editor/index.js`

```js
createEditor({ parent, text, language, onChange, onCaret })
// language: a CodeMirror Extension from a language layer, or null for plain text
// onChange(): called after each edit, with no arguments; read text() when you need it
// onCaret(position): called when the caret moves
// returns { view, text(), setText(text), setLanguage(ext), caret(), goTo(position, { flash }), focus(), destroy() }
```

`positions.js` converts between document offsets and `{ line, column }`.
`theme.js` holds the classes every language layer uses, so that Markdown and
LaTeX look like one editor:

| Class | Meaning |
| --- | --- |
| `mt-source` (line) | a line shown as code: monospace, tinted background. Environments, display math, tables, raw HTML |
| `mt-syntax` | markup that is not content: command names, braces, `**`, `$`. Dimmed |
| `mt-h1` … `mt-h4` | heading text |
| `mt-em`, `mt-strong`, `mt-mono`, `mt-underline` | emphasis, bold, verbatim, underline |
| `mt-chip` | a citation or cross-reference key |
| `mt-comment` | a comment |
| `mt-math` | an inline math widget |
| `mt-tex` | the TeX of a formula shown as source (being edited, not renderable, or display math inside a paragraph) |

Everything not marked is prose, in the reading font.

### Language layer (A) — `src/renderer/src/editor/languages/latex/index.js`

```js
export const latex = () => Extension          // everything the editor needs for .tex
export const outline = (text) => [{ level, title, line }]   // \part … \subsubsection, for the sidebar
export const decorations = (state, from, to) => [{ from, to, class | widget | line }]
```

- `decorations` is a pure function of the editor state and a range, so it can
  be tested in plain node (the repo's vitest has no DOM). The view plugin
  calls it for the visible range only.
- Decorations never change the document. A replaced range (rendered inline
  math) shows its source again whenever the selection touches it.
- Inline `$…$` and `\(…\)` are rendered with KaTeX (already a dependency),
  with the `\newcommand`s and `\DeclareMathOperator`s found in the document
  passed as macros. When KaTeX cannot render it, the source stays, styled as
  math. No error boxes.
- Environments (`equation`, `align`, `table`, `figure`, `tikzpicture`, any
  `\begin…\end`), `\[…\]`, `$$…$$` and the preamble are `mt-source` lines.
  They are never replaced by a rendering.
- The inline math widget goes in `src/renderer/src/editor/widgets/math.js`,
  written so the Markdown layer can use it unchanged.

### PDF pane and sync (B)

```js
// src/main/latex/synctex.js   (main process; the build folder's PDF has its .synctex.gz beside it)
pdfToSource(pdfPath, pdfPosition)   // → { file, line } | null
sourceToPdf(pdfPath, { file, line }) // → [PDF box]

// src/common/latex/syncMatch.js   (no imports: used by main, renderer and tests)
refineInSource(text, line, context)        // → { line, column, exact } ; `exact` false when it fell back to the line start
contextAtSource(text, { line, column })    // → Click context, as the PDF would show the words
locateOnPage(words, context, nearBoxes)    // words: [{ text, x, y, width, height }] → PDF box | null
```

```
// src/renderer/src/components/pdfPreview/PdfPreview.vue
props   pdfPath, revision            a new revision means the file was rebuilt
emits   sync-click  { position: PDF position, context: Click context }     on Cmd/Ctrl+click
exposes reveal(box, { flash })       scroll the box into view and mark it
```

- A rebuild must not flash or lose the reader's place: draw the new pages
  before removing the old ones, and keep the scroll position by content.
- Decide how the pane reads the PDF (the dissertation is 174 pages, so think
  about not sending the whole file over IPC on every rebuild) and tell the
  lead what to register at app start.
- **The accuracy harness is the heart of this.** `tests/latex/`: compile real
  documents, sample words from the PDF, and measure, in both directions, how
  often the answer is the exact word and the exact character. Report numbers
  by category (body text, citations, captions, headings, math, footnotes).
  A first crude matcher got 345 of 400 words on the STEAM paper; the misses
  were citations, equation numbers, captions (SyncTeX names the
  `\includegraphics` line) and words hyphenated across lines. Each has a
  right answer: a citation lands on its `\cite` key, an equation number on
  its environment, and so on. Documents to test on: `~/code-and-data/turbulon-model/paper/main.tex`,
  the dissertation and papers under `~/code-and-data/thomas-context/writing-by-thomas/`
  where they have sources, anything else with a `.tex` under `~/code-and-data`.
  **Copy a document to a scratch folder before compiling it. Never build in
  Thomas's own folders.**

### IPC (lead registers; B and A supply the functions)

`mt::latex-build`, `mt::latex-pdf-to-source`, `mt::latex-source-to-pdf`.

## Working rules

- Branch from `new-editor`, in your own git worktree. Commit to your own
  branch (`new-editor-latex`, `new-editor-pdf`). Do not push to `trunk`.
- No new dependencies without asking the lead. CodeMirror 6
  (`@codemirror/state`, `view`, `language`, `commands`, `search`,
  `lang-markdown`, `@lezer/markdown`) and `pdfjs-dist` are installed at exact
  versions. Use `npm ci`.
- Every behaviour comes with a unit test (`npm test`, vitest in plain node).
- The end-to-end suite opens app windows on the real display, and Thomas has
  asked to be warned first. On Linux, run it as
  `MT_E2E_HEADLESS=1 npm run test:e2e` (after `npm run build`), which shows
  no windows. Never run it without that on Linux, or at all on the Mac,
  without asking.
- Performance is a requirement, not a later pass. Typing must stay fast in a
  300 KB file: do work for the visible range, parse incrementally, and
  measure before reporting done.
- Write code a scientist can read. Comments say what the code does, in plain
  words. No silent fallbacks: if something cannot be done, say so to the
  caller. Delete what you supersede.
- Read `CLAUDE.md` first. When you finish, or are blocked, message the lead
  session with what you built, what you measured, and what is not done.
