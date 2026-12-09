# The editor: design and contracts

Built 2026-12-06 on branch `new-editor`, replacing the Muya block editor and
the CodeMirror 5 source mode. This file records what was asked for, what was
decided and why, and the contracts between the parts.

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
2. **Muya is gone.** Its block tree re-exported the whole document on
   save, which is what changed text the user had not touched. What it did for
   export (the `marked` fork, `exportHtml`, the blog post template) works on
   the markdown text and was kept: `src/common/marked/`,
   `src/renderer/src/export/`.
3. **LaTeX builds run through latexmk into a cache folder** (`src/main/latex/`),
   from the text the editor holds, saved or not. Three PDFs come of it: the
   build folder's own; the one on show (`shown/`), which the preview draws;
   and the one beside the `.tex`, written only by an error-free build of the
   saved text. See "Builds" below.
4. **Sync is two stages.** SyncTeX gives a line and no column (pdfTeX records
   none), and Thomas writes a paragraph per line, so SyncTeX alone is
   paragraph-accurate. The second stage aligns the clicked word and its
   neighbours against the source text of that line
   (`common/latex/syncMatch.js`). Lines are mapped between the text the PDF
   was built from and the live buffer (`mapLine`), so a click lands right
   while the editor is ahead of the page.
5. **The preview belongs to the document** (`components/preview/`): the page
   of a blog post or the PDF of a LaTeX document, hidden, docked beside the
   editor, or in its own window (`src/main/preview/`). One `PreviewPane.vue`
   serves all three; `previewOf(tab)` says what it shows.

## Layout

| Area | Files |
| --- | --- |
| Editor core | `src/renderer/src/editor/{index,theme,find,jump,positions,autoPair,selection,comments}.js` |
| Language layers | `src/renderer/src/editor/languages/{markdown,latex}/`, listed in `languages/index.js`; `editor/widgets/` |
| App integration: tabs, save, when to build, toolbar, menus | `components/editorWithTabs/textEditor.vue`, `store/latexBuilds.js` |
| Preview: pane, window, sync glue | `components/preview/`, `components/pdfPreview/`, `src/main/preview/` |
| Build service | `src/main/latex/{build,buildDir,sourceCopy,shown,project,log,synctex,index}.js` |
| Sync, pure | `src/common/latex/syncMatch.js`, `src/common/blogSync/` |
| Blog posts: pairing, page served with unsaved text, click and reveal | `components/blogPost/pairing.js`, `src/main/blogPreview/`, `src/preload/blogPreview.js`, `components/preview/blogSync.js` |

## Contract

### Positions

```
Source position   { file, line, column }   file absolute; line 1-based;
                                           column 0-based, in UTF-16 units
PDF position      { page, x, y }           page 1-based; x, y in PDF points
                                           from the top-left corner of the
                                           page's media box, y downward
PDF box           { page, x, y, width, height }
Click context     { word, offset, before, after, figure? }
                                           `word` as the PDF shows it, `offset`
                                           the index in it of the character
                                           boundary nearest the click, `before`
                                           and `after` up to 15 neighbouring
                                           words each, in reading order
```

### Editor core — `src/renderer/src/editor/index.js`

```js
createEditor({ parent, text, language, onChange, onCaret, onModClick, onScroll })
// language: a CodeMirror Extension from a language layer, or null for plain text
// onChange(): called after each edit, with no arguments; read text() when you need it
// onCaret(position, state): called when the caret or the selection moves
// onModClick(position): a click with Cmd (macOS) or Ctrl held; the click does nothing else
// returns { view, state(), text(), setText(text), setLanguage(ext),
//           open(text, ext), snapshot(), restore(snapshot),      one view, many tabs
//           caret(), selectedText(), goTo(position, { flash, end, top }),
//           scrollTop(), lineAtTop(below), run(command), undo(), redo(), selectAll(),
//           find(value, options), findStep('next' | 'prev'), replace(...), findState(),
//           focus(), destroy() }
```

`positions.js` converts between document offsets and `{ line, column }`.
`theme.js` holds the classes every language layer uses, so that Markdown and
LaTeX look like one editor:

| Class | Meaning |
| --- | --- |
| `mt-source` (line) | a line shown as code: monospace, tinted background. Environments, display math, tables, raw HTML |
| `mt-syntax` | markup that is not content: command names, braces, `**`, `$`. Dimmed; the marks of inline spans and headings are hidden where the selection is not (`languages/reveal.js`: `HIDE_MARKS`, and what is held still while a click or a composition goes on), and moving or deleting by word takes them with their word (`languages/words.js`) |
| `mt-link` | a link's text |
| `mt-h1` … `mt-h4` | heading text |
| `mt-em`, `mt-strong`, `mt-mono`, `mt-underline` | emphasis, bold, verbatim, underline |
| `mt-chip` | a citation or cross-reference key |
| `mt-comment` | a comment |
| `mt-math` | an inline math widget |
| `mt-tex` | the TeX of a formula shown as source (being edited, not renderable, or display math inside a paragraph) |
| `mt-code-keyword`, `-string`, `-comment`, `-number`, `-name` | code in a named language: a Markdown fence tagged `python`, a minted or lstlisting body. Prism's tokens (`languages/code.js`; Prism was already there for the HTML export); a theme sets `--mtCodeKeyword` and the like, or takes the light defaults |
| `mt-bracket`, `mt-bracket-unmatched` | the bracket beside the caret and its partner, in code and math only, never prose (`languages/brackets.js`; each layer's `bracketRegion` says where). In math `[0, 1)` is a pair and `\left.` / `\right.` pair with anything |

Everything not marked is prose, in the reading font.

### Language layer — `src/renderer/src/editor/languages/latex/index.js`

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

### PDF pane and sync

```js
// src/main/latex/synctex.js   (main process; everything it reads is beside the PDF it is given)
pdfToSource(pdfPath, pdfPosition)    // → { file, line } | null   a reference-list click answers with the .bib entry
sourceToPdf(pdfPath, { file, line }) // → [PDF box]

// src/common/latex/syncMatch.js   (no imports: used by main, renderer and tests)
refineInSource(text, line, context)        // → { line, column, exact, kind }
contextAtSource(text, { line, column })    // → Click context, as the PDF would show the words
locateOnPage(words, context, nearBoxes)    // → { page, x, y, width, height, caret, index } | null
mapLine(fromText, toText, line)            // a line of one text in another (built ↔ live)
```

```
// src/renderer/src/components/pdfPreview/PdfPreview.vue
props   pdfPath, revision            a new revision means the file was written again
emits   sync-click  { position: PDF position, context: Click context }     on Cmd/Ctrl+click
exposes reveal({ boxes, context }, { flash })   → Promise<{ found }>
```

`components/preview/latexSync.js` puts the two stages together for the app.
`npm run test:sync-accuracy` grades both directions on real documents
(copies, in a scratch folder: **never build in Thomas's own folders**).
On three of his papers: body text 99.5 to 100% exact character, source to
PDF 100%, a click about 4 ms.

### Builds

```
~/.cache/marktext/latex/main-3f9c2ab41d07/     (macOS: ~/Library/Caches/marktext/latex)
  source.txt, last-used      whose folder this is; removed after 60 days unused
  main.aux, main.log, main.pdf, main.synctex.gz, ...   latexmk's own
  source/                    the text being compiled: the root, and open files with unsaved changes
  shown/                     the build on show: main.pdf, its SyncTeX data (naming the
                             document's own files), .aux/.bcf, and source/ as it was built
```

- The renderer asks for a build (`store/latexBuilds.js`) when a document
  opens, when it is saved or reloaded from disk, and 400 ms after each edit,
  sending the unsaved text of the open files. Builds of one document never
  overlap; one waits, on the newest text.
- latexmk runs in the document's folder on `source/<root>` with TEXINPUTS
  naming `source/` first. It only watches files the last run read, so it is
  run with `-g` whenever a file joins or leaves `source/`.
- Read from disk until saved: a `.bib`, a file `\input` by a path starting
  `./` or `../`, a file outside the root's folder.
- A build of unsaved text with more errors than the build on show is not
  shown. A build of the saved text always is.

### IPC

`mt::latex-build { tabId, pathname, unsaved }`, `mt::latex-build-started`,
`mt::latex-built`, `mt::latex-pdf-to-source`, `mt::latex-source-to-pdf`,
`mt::latex-built-text`; the preview window: `mt::preview-window-*`,
`mt::preview-show`, `mt::preview-message`, `mt::preview-event`.

## Rules that held up

- Every behaviour comes with a test: unit (`npm test`, plain node) where the
  logic is pure, end-to-end where it is in the DOM.
- Performance is a requirement. Typing must stay fast in a 300 KB file: work
  for the visible range, parse incrementally, measure.
- No silent fallbacks: if something cannot be done, say so to the caller.
  Delete what is superseded.
