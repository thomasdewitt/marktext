# Project Architecture

## Overview

- `.`: Configuration files
- `package.json`: Project settings
- `build/`: Contains generated binaries
- `dist/`: Build files for deployment
- `docs/`: Documentation and assets
- `resources/`: Application assets using at build time
- `node_modules/`: Dependencies
- `src`: MarkText source code
  - `common/`: Code with no Electron in it. It can be used from every other folder and from tests.
  - `main/`: Main process source files that require Electron main-process APIs. `main` files can use `common` source code.
  - `renderer`: The windows. Requires Electron renderer-process APIs and may use `common` source code.
- `static/`: Application assets (images, themes, etc)
- `test/`: Contains (unit) tests

## Introduction to MarkText

MarkText is an editor for Markdown and LaTeX, built with HTML, JS and CSS on Electron, with a Vue 3 / Pinia interface.

The editor is one CodeMirror 6 view (`src/renderer/src/editor/`) whose document is the file's text, character for character. What makes a `.md` or `.tex` read as formatted text is a language layer that decorates the source and never changes it. The design, with its reasons, is in [NEW_EDITOR.md](NEW_EDITOR.md).

The main process has full access to Electron and the OS: file IO, native dialogs, the windows, LaTeX builds. It must not be blocked by long synchronous work. A renderer process is started for each window; it holds the interface (`src/renderer/src/components`), the state (`src/renderer/src/store`) and the editor.

### Application entry points

There are two entry points to the application:

- `src/main/index.js` for the main process that is executed first and only once per instance. Once the application is initialized, it's safe to access all the environment variables and single-instances and the application (`App`) is started (`src/main/app/index.js`). You can use the application after `App::init()` is run successfully.
- `src/renderer/main.js` for each editor window. At the beginning libraries are loaded, the window is initialized and Vue components are mounted.

### Main- and renderer process communication

Main- and renderer process communicate asynchronously via [inter-process communication (IPC)](code/IPC.md) and it's mainly used for IO and user interaction with native dialogs.

### Editor window (renderer process)

TBD

### Examples

#### Opening a markdown document and render it

`MarkdownDocument` is a document that represents a markdown file on disk or an untitled document. To get a markdown document you can use the `loadMarkdownFile` function that asynchronously returns a `RawMarkdownDocument` (= `MarkdownDocument` with some additional information) in the main process.

**Overall steps to open a file:**

1. Click `File -> Open File` and a file dialog is shown that emit `app-open-file-by-id` with the editor window id to open the file in and resolved absolute file path.
2. The application (`App` instance) tries to find the specified editor and call `openTab` on the editor window. A new editor window is created if no editor window exists.
3. The editor window tries to load the markdown file via `loadMarkdownFile` and send the result via the `mt::open-new-tab` event to the renderer process.
  - Each opened file is also added to the filesystem watcher and the full path is saved to track opened file in the current editor window.
4. The event is triggered in `src/renderer/store/editor.js` (renderer process), does some checks and create a new document state that represent a markdown document and tab state.
5. The new created tab is either opened and the `file-changed` event is emitted or just added to the tab state.
6. The editor (`components/editorWithTabs/textEditor.vue`) listens on this event and shows the document.
