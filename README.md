# File Enhance MD (`file-enhance-md`)

English | [简体中文](README.zh-CN.md)

A read-only enhanced **Files** panel mod for [Herdr](https://herdr.dev) that adds rich Markdown preview, offline inline Mermaid diagrams, a floating draggable/resizable diagram window, workspace-wide file filtering, and one-click terminal references.

![File Enhance MD](preview.png)

## Features

- **Markdown Preview & Source View**
  - `.md` and `.markdown` files open directly in a read-only **Preview** with compact YAML frontmatter, literal rendering of angle-bracket tags (`.raw_html(false)`), and a one-click **Source View** toggle.
  - Non-Markdown files open in a read-only syntax-highlighted **Source View** with line numbers.
  - **Preview Zoom (`75%–200%`)** via toolbar buttons, `Ctrl/Cmd + wheel`, or trackpad pinch (persisted across reloads), scaling text and inline diagrams together.
- **Offline Inline Mermaid Diagrams**
  - Bundled pure-JS Mermaid renderer (`beautiful-mermaid`, zero browser/CLI/network dependencies) supporting Flowcharts, Sequence, State, Class, ER, and XY charts with automatic light/dark Herdr theme syncing.
  - Graceful fallback to highlighted Mermaid source blocks for unsupported diagram types or syntax errors, plus per-card **Source / Graphic** toggle.
- **Floating Draggable & Resizable Diagram Window**
  - Clicking any inline diagram opens a non-dimming floating window immediately using the already-rendered preview graphic (with silent high-density background upgrade), leaving Markdown and terminals behind it sharp and interactive.
  - Drag the title bar to move the window (Herdr remembers its spot); drag the bottom-right grip, right edge, or bottom edge to resize it.
  - Inside the canvas: left-drag to pan in 2D, scroll mouse wheel (no modifier needed) or pinch to zoom `25%–500%` around the pointer, click `Fit` or double-click to recenter (`Fit` scales below `25%` when needed for very wide charts), and press `Escape` or click `Close` to dismiss.
- **One-Click Terminal References**
  - Cite a **Preview** selection (via floating popup or header button using exact original Markdown source offsets), a **Source View** selection (exact 1-based line range in a fenced code block), a **Diagram** card, or an entire file (`@relative/path`).
  - Primary **Reference** action pastes into the focused terminal/agent input without pressing Enter (falling back to clipboard copy + toast if no terminal is active); **Copy** copies without touching the terminal.
- **Workspace-Wide File Filter & Live Reload**
  - Always-visible slim search input filters workspace paths with case-insensitive, space-separated multi-keyword matching (respecting `.gitignore`, up to 100 matches with Git status marks) across both local and remote SSH spaces; `Escape` clears and restores your exact tree expansion.
  - Automatically reloads open files and changed diagrams when modified on disk, deferring refreshes while you hold an active selection.

## Installation

Node.js and npm are **not** required to install or run the mod—the bundled renderer is prebuilt inside [`mods/file-enhance-md/`](mods/file-enhance-md/).

1. **Install the mod** (copy or symlink into Herdr's `mods/` directory):
   ```sh
   git clone https://github.com/Sooodx/herdr-file-md.git
   ln -s "$PWD/herdr-file-md/mods/file-enhance-md" ~/.config/herdr-app/mods/file-enhance-md
   ```

2. **Clone Herdr's shipped `main` layout** (Herdr overwrites shipped layouts on startup):
   ```sh
   herdr-app do layout.clone '{"name":"main","as":"main-file-md"}'
   ```

3. **Point the cloned layout's `files` block at `file-enhance-md`** in `~/.config/herdr-app/layouts/main-file-md.json` (keeping `"id": "files"` and `"props": { "bare": true }` so the native tab-bar toggle and per-space panel memory keep working):
   ```json
   {
     "id": "files",
     "type": "block",
     "content": {
       "mod": "file-enhance-md",
       "props": {
         "bare": true
       }
     }
   }
   ```

4. **Verify**:
   ```sh
   herdr-app check ~/.config/herdr-app/mods/file-enhance-md
   ```

> **CJK fonts**: Chinese/Japanese/Korean labels in Mermaid diagrams render using system-installed CJK fonts (such as `Noto Sans CJK SC`, `PingFang SC`, or `Microsoft YaHei`).

## Development

```sh
# Run the headless behavioral test suite (Node.js built-in test runner)
npm test

# Rebuild mods/file-enhance-md/beautiful-mermaid.js and THIRD-PARTY-NOTICES.txt
npm ci
npm run build:mermaid

# Validate the mod inside Herdr's runtime
herdr-app check ~/.config/herdr-app/mods/file-enhance-md
```

See [RECIPE.md](RECIPE.md) for the full visual/behavioral specification formatted for `herdr.dev/mods`, and [`examples/workflow.md`](examples/workflow.md) for the sample Markdown document shown in the screenshot.

## Third-Party Notices

Bundled Mermaid layout/rendering dependencies and their licenses (MIT, BSD-2-Clause, EPL-2.0) are documented in [`mods/file-enhance-md/THIRD-PARTY-NOTICES.txt`](mods/file-enhance-md/THIRD-PARTY-NOTICES.txt).
