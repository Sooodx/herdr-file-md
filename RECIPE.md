# File Enhance MD

A read-only Files panel for Herdr. Find a file without expanding its parents, read Markdown with inline Mermaid diagrams, and send the exact passage you’re reading back to your terminal without submitting it.

![File Enhance MD](preview.png)

## What you see

- **Browser:** the original Files header, 32 px tall and borderless in bare mode. A 27 px File Filter sits above the tree. Folder chevrons show expansion; files carry right-aligned Git marks (`A`, `M`, `D`, `U`). Filter results use workspace-relative paths instead of indentation.
- **Reader:** Back and the relative path in the first row; Preview/Source View, zoom, and Reference/Copy in the toolbar. Preview shows a compact YAML metadata bar, formatted prose, and Diagram cards with 33 px action bars. Source View shows read-only code with line numbers and theme-aware syntax colors.
- **Overlays:** a floating Diagram window, initially 680×500 px when there is room, with minus, percentage/Fit, plus, 100%, and Close in its title bar. A diagonal grip marks its bottom-right corner. The workspace behind it stays sharp and undimmed. A separate small popup appears near the end of a settled Preview Selection. Colors follow the active Herdr palette.

## How it behaves

Expand folders as usual, or type any space-separated pieces of a path in the Filter. Clear the field or press Escape to blur it and return to exactly the same folder expansion. Markdown opens in Preview; other text opens in Source View. Back returns to the same browser. Expanded folders and the current file are remembered separately for each space and working directory while the panel is loaded.

Scroll the file list, Preview, or Source View independently of the terminal. In Preview, use −/+, Ctrl/Cmd + wheel, or trackpad pinch to scale the text and graphics from 75% to 200%. Click the percentage to reset to 100%. Preview remembers the setting; wide graphics can scroll sideways.

Click a graphic to open it at Fit in the floating Diagram window. Drag the title bar to move the window, or drag the bottom-right grip, right edge, or bottom edge to resize it. Click and scroll the Markdown Preview or type in your terminal without dismissing the Diagram. Opening another Diagram replaces the window in place and keeps its size.

Inside the window, scroll the mouse wheel (no modifier needed) or pinch to zoom around the pointer, or use −/+. Manual zoom ranges from 25% to 500%. Fit can go below 25% to show an especially large diagram, and zooming in starts from that overview. Left-drag the canvas to pan the graphic without moving the window. Click percentage/Fit or double-click the canvas to recenter and fit the image. 100% recenters at actual size. Use Close or press Escape while the Diagram window has focus. Source/Graphic switches just that card. Unsupported or failed diagrams show their source and a short explanation. Select prose for a floating Insert into terminal/Copy menu. In either view, use the header to reference the Selection or the whole file; on a Diagram use that card’s Reference or Copy. Insert pastes into the active terminal without Enter and copies with a notice if no terminal is active. Disk changes refresh the open file; a Selection delays the refresh until it clears.

## Built from

Copy or symlink `mods/file-enhance-md/` into `~/.config/herdr-app/mods/`. Duplicate the standard layout with `herdr-app do layout.clone '{"name":"main","as":"main-file-md"}'`. In the clone, keep the existing `files` layout node ID and replace its `content` with `{"mod":"file-enhance-md","props":{"bare":true}}`. Do not edit the shipped layout or Files mod. This preserves the shipped tab bar’s Files toggle and per-space panel memory. The panel does not opt into directional pane focus.

The GPUI shell uses `Input`, `TextView.markdown` with raw HTML disabled and a scaled text size, a read-only `Editor`, `Scrollbar`, `svg`, and `image`. `mod.json` declares `{"place":"none"}` (without `focusable: true`), and the mod ships five monochrome SVG icons (`chevron-down.svg`, `chevron-right.svg`, `file.svg`, `folder.svg`, `resize.svg`). It saves Preview zoom in `localStorage` and Diagram window size in both `shared`/`setShared` and `localStorage` so different Diagrams inherit the same dimensions.

The mod calls `herdr` functions `appHome`, `checking`, `closeOverlay`, `exec`, `focused`, `notify`, `openOverlay`, `panes`, `props`, `readTextFile`, `run`, `settings`, `setShared`, `shared`, `spaces`, `terminals`, `theme`, `watchFolder`, `window`, and `writeTextFile`. It runs read-only `git status`, `git rev-parse`, `git ls-files`, and bounded directory listings (`sh` or PowerShell), falling back to pruned `find` or PowerShell traversal. `watchFolder` handles local changes; a 500 ms active-window poll (paused when `window()?.visible === false` and restarted in `render`) covers remote SSH and unavailable watches. References use `cx.write_to_clipboard`, `run("terminal.paste")`, and `notify`. The same mod opens itself with `openOverlay`: a keyed `kind: "window"` for `overlayMode: "lightbox"`, or `kind: "popup"` for `"selection-popup"`.

The bundled `beautiful-mermaid.js` and notices are prebuilt. `npm ci && npm run build:mermaid` rebuilds them from the lockfile; Node and npm are not needed to install or run the mod. `examples/workflow.md` is the document in the screenshot.

## Watch out

- Keep ELK’s isolated global shim, inherited `toString` fix, and synchronous dispatcher. Strip font imports, resolve SVG color variables and sRGB mixes, and paint an explicit background. Share the raw Mermaid layout across view copies. The lightbox immediately displays the existing Preview asset, then upgrades it without another layout. Its background raster is capped at 2.5× density, 2,400 px per side and 3 MP. Install a CJK font such as Noto Sans CJK SC to see Chinese labels. The renderer supports a subset of Mermaid, not the full upstream syntax; some unsupported statements may be ignored by its parser.
- Bound each custom scroll area inside a relative flex child with an absolute native scroller and separate, same-ID `Scrollbar`s. The convenience `overflow_y_scrollbar()` wrapper can make a flex viewport grow to its content height and stop scrolling.
- Let the Diagram window size itself from its root. Its usual range is 340×240 px to 92% of the app viewport, with a smaller minimum when space is tight. Stop pointer presses on buttons, the resize grips, and the diagram canvas so only the title bar moves the window.
- Cache outside `mods/`, under `appHome()/data/file-enhance-md/`. Include the diagram source and palette in the filename, and **await** the local SVG write before mounting its image. Skip host side effects during `herdr-app check`.
- Keep original UTF-16 source offsets and 1-based inclusive file lines, including frontmatter and CRLF. If Preview supplies no source range, use its plain text and the narrowest reliable line range. Show a notice, not truncation, when a Reference exceeds 200 lines.
- Cap lazy listings at 500 per folder and 5,000 total, Filter results at 100, file reads at Herdr’s 1 MiB limit, and displayed text at 400,000 characters. Large or unsupported Diagrams fall back to source. No workspace writes or relative Markdown image rewriting.

## Done when

- `npm test` passes the headless document, diagram, Reference, workspace, zoom and reload scenarios. `herdr-app check ~/.config/herdr-app/mods/file-enhance-md` passes without creating or updating any cache files.
- The cloned layout opens the Files panel with the shipped toggle. Filter finds a nested file before expansion and Escape restores the tree. Source View shows original line numbers and the Preview shows literal angle brackets.
- Real wheel input moves a long file list, Markdown Preview, and Source View. Preview zoom changes both text and Diagram sizes and survives reopening the mod. The Diagram window opens with the image already visible and stays open while Preview scrolls or the terminal takes input. Dragging the title bar moves the window, dragging the grip resizes it and re-fits the image, and dragging inside pans only the diagram. Plain wheel zooms around the pointer. Close and focused Escape dismiss it.
- The example renders labeled flowchart, sequence and state cards in both Herdr palettes and shows source for the unsupported pie diagram.
- A scoped Reference from the popup reaches the terminal unsubmitted; Copy leaves the terminal alone. Editing the open file externally refreshes it after the Selection clears. `herdr-app status` has no errors.
