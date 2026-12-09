# File Enhance MD (`file-enhance-md`)

English | [简体中文](README.zh-CN.md)

A read-only enhanced **Files** panel mod for [Herdr](https://herdr.dev) that adds rich Markdown preview, offline inline Mermaid diagrams, standalone and Markdown-inline image preview (raster + SVG), a floating draggable/resizable **Lightbox** window, workspace-wide file filtering, and one-click terminal references.

![File Enhance MD](preview.png)

## Features

- **Markdown Preview & Source View**
  - `.md` and `.markdown` files open directly in a read-only **Preview** with compact YAML frontmatter, literal rendering of angle-bracket tags (`.raw_html(false)`), inline Mermaid **Diagrams**, inline workspace-local images, and a one-click **Source View** toggle.
  - Non-Markdown text files open in a read-only syntax-highlighted **Source View** with line numbers.
  - **Preview Zoom (`75%–200%`)** via toolbar buttons, `Ctrl/Cmd + wheel`, or trackpad pinch (persisted across reloads), scaling prose, inline diagrams, and inline image cards together.
- **Standalone & Markdown-Inline Image Preview**
  - Supports `png`, `jpg`/`jpeg`, `webp`, `gif`, `bmp`, `ico`, and `svg` with a dedicated image icon in the directory tree and **File Filter**.
  - Standalone images open at `min(Fit, 100%)` (large images fit uncropped; small icons stay crisp at 100%) with independent `25%–500%` zoom, pixel dimensions (`W × H`) / format / size metadata, persisted `Grid / Light / Dark` transparency backdrop switching, and same-directory `‹ / ›` + Left/Right arrow navigation.
  - Standalone `.svg` files preserve original author colors and include a **Preview / Source View** toggle (with XML syntax highlighting, line-scoped **Selection** references, and graceful Source View fallback when malformed or oversized).
  - Block-level workspace-relative images in Markdown **Preview** (`![alt](path)`, optional titles, `<...>` and `%20` paths) render as lightweight inline cards with `Reference` / `Copy` and click-to-zoom; workspace-escaping paths and symlinks are blocked, while external `http(s)://` URLs, inline-in-prose images, and raw `<img>` tags stay offline in prose.
  - Preflighted size caps (**10 MiB** local / **5 MiB** remote SSH) with change-stamp skipping on unchanged polls and bounded SHA-256 disk caching (**64 files / 100 MiB** oldest-first eviction).
- **Offline Inline Mermaid Diagrams**
  - Bundled pure-JS Mermaid renderer (`beautiful-mermaid`, zero browser/CLI/network dependencies) supporting Flowcharts, Sequence, State, Class, ER, and XY charts with automatic light/dark Herdr theme syncing.
  - Graceful fallback to highlighted Mermaid source blocks for unsupported diagram types or syntax errors, plus per-card **Source / Graphic** toggle.
- **Floating Draggable & Resizable Lightbox Window**
  - Clicking any inline diagram, standalone image, or Markdown inline image card opens a non-dimming floating **Lightbox** window immediately (reusing the preview asset, with silent high-density background upgrade for Mermaid diagrams), leaving Markdown and terminals behind it sharp and interactive.
  - Drag the title bar to move the window (Herdr remembers its spot); drag the bottom-right grip, right edge, or bottom edge to resize it.
  - Inside the canvas: left-drag to pan, or use the mouse wheel (no modifier) or pinch to zoom around the pointer. Manual zoom is `25%–500%`. When `Fit` is below `25%`, zooming in eases up from the overview instead of jumping to `25%`. Click `Fit` or double-click the canvas to recenter and fit again.
  - For images, switch the `Grid / Light / Dark` backdrop. When opened from a standalone image, use `‹ / ›` or Left/Right arrow keys to browse siblings and update the linked panel. Press `Escape` while the Lightbox has focus or click `Close` to dismiss.
- **One-Click Terminal References**
  - Cite a **Preview** selection (via floating popup or header button using exact original Markdown source offsets), a **Source View** selection (exact 1-based line range in a fenced code block, including SVG source), a **Diagram** card, an inline/standalone image, or an entire file (`@relative/path`).
  - Primary **Reference** action pastes into the focused terminal/agent input without pressing Enter (falling back to clipboard copy + toast if no terminal is active); **Copy** copies without touching the terminal.
- **Workspace-Wide File Filter & Live Reload**
  - Always-visible slim search input filters workspace paths with case-insensitive, space-separated multi-keyword matching (respecting `.gitignore`, up to 100 matches with Git status marks) across both local and remote SSH spaces; `Escape` clears and restores your exact tree expansion.
  - Automatically reloads open text files, changed diagrams, standalone images, sibling lists, and inline Markdown images when modified on disk, deferring refreshes while you hold an active selection.

## Installation

Node.js and npm are **not** required to install or run the mod—the bundled renderer is prebuilt inside [`mods/file-enhance-md/`](mods/file-enhance-md/).

### Option 1: Install with an Agent in Herdr (Recommended)

In Herdr, ask your coding agent to install this mod directly:

> Install the Herdr mod from `https://github.com/Sooodx/herdr-file-md` and replace the `files` panel in my layout with `file-enhance-md` (clone `main` first if I'm on the shipped layout, otherwise update my active custom layout in place, keeping `"id": "files"` and `"props": { "bare": true }`), then run `herdr-app check`.

The agent will follow `~/.config/herdr-app/AGENTS.md` to copy [`mods/file-enhance-md/`](mods/file-enhance-md/), wire up your layout without overwriting shipped files, and verify the mod.

### Option 2: Manual Installation

1. **Install the mod** (copy or symlink into Herdr's `mods/` directory):
   ```sh
   git clone https://github.com/Sooodx/herdr-file-md.git
   ln -s "$PWD/herdr-file-md/mods/file-enhance-md" ~/.config/herdr-app/mods/file-enhance-md
   ```

2. **Clone Herdr's shipped `main` layout** (Herdr overwrites shipped layouts on startup; skip this step if you already use a custom layout):
   ```sh
   herdr-app do layout.clone '{"name":"main","as":"main-file-md"}'
   ```

3. **Point your layout's `files` block at `file-enhance-md`** in `~/.config/herdr-app/layouts/main-file-md.json` (or your active custom layout file), keeping `"id": "files"` and `"props": { "bare": true }` so the native tab-bar toggle and per-space panel memory keep working:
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
