import { View, div } from 'gpui-kit';
import { EditorState, InputState, h_flex, v_flex } from 'gpui-base';
import { checking, props, settings, theme, window } from 'herdr';
import { FileSession } from './core/session.js';
import { arrowDirection, LIGHTBOX_HEADER, LightboxSession } from './core/lightbox.js';
import { imagePreview } from './core/raster.js';
import { dispatchReference } from './core/reference.js';
import { appViewport, dismissOverlay, hostScope, imageBackdrop, loadLightboxWindowSize, loadPreviewZoom,
  saveLightboxWindowSize, savePreviewZoom, sharedDiagramAssets, sharedRasterCache, showOverlay } from './host.js';
import { backdropButton, button, label, lightboxCanvas, lightboxResizeHandles, navigationButtons, panel } from './ui.js';

export default class FileEnhanceMarkdown extends View {
  init(_props, cx) {
    this.options = props() ?? {};
    if (this.options.overlayMode === 'selection-popup') return;
    if (this.options.overlayMode === 'lightbox') {
      this.diagramInputScale = settings().zoom || 1;
      this.lightbox = new LightboxSession(this.options, {
        assets: sharedDiagramAssets(),
        cache: sharedRasterCache(),
        savedSize: loadLightboxWindowSize(),
        viewport: appViewport(this.diagramInputScale),
      });
      this.lightboxFocus = cx.focus_handle();
      if (!checking()) {
        this.lightboxFocus.focus();
        this.lightbox.start(hostScope(cx));
        if (this.lightbox.hasPolling && window()?.visible !== false) this.startPolling(cx);
      }
      return;
    }
    this.session = new FileSession(loadPreviewZoom(), sharedDiagramAssets(), sharedRasterCache());
    this.imageFocus = cx.focus_handle();
    this.rasterViewport = { width: 340, height: 280 };
    this.width = 340;
    this.input = InputState.new({ placeholder: 'File Filter…' });
    this.input.on('focus', (_e, cx) => { this.filterFocused = true; cx.notify(); });
    this.input.on('blur', (_e, cx) => { this.filterFocused = false; cx.notify(); });
    this.input.on('change', (_e, cx) => {
      const value = this.input.value();
      if (!value && this.session.context?.query) this.clearFilter(cx);
      else { this.session.setFilter(value, hostScope(cx)); cx.notify(); }
    });
    if (checking()) return;
    this.syncLocation(cx);
    if (window()?.visible !== false) this.startPolling(cx);
  }

  close() {
    this.stopPolling();
    this.session?.close();
    this.lightbox?.close();
    this.imageFocus?.release();
    this.input?.release();
    this.editor?.release();
    this.lightboxFocus?.release();
    dismissOverlay(this.popup);
  }

  host(cx) { return hostScope(cx, () => this.editorRange()); }

  startPolling(cx) {
    if (this.pollTask && !this.pollTask.is_done()) return;
    this.pollTask = cx.timer.every(500, cx => {
      if (window()?.visible === false) { this.stopPolling(); return; }
      if (this.lightbox) this.lightbox.poll(hostScope(cx));
      else this.session.poll(this.host(cx), this.editorRange());
    });
  }

  stopPolling() {
    this.pollTask?.cancel();
    this.pollTask = null;
  }

  syncLocation(cx) {
    if (!this.session.syncLocation(this.host(cx))) return;
    const popup = this.popup;
    this.popup = null;
    this.popupBlock = null;
    const defer = callback => cx.spawn(async task => {
      await task.sleep(1); // Leave render before changing retained host state.
      callback(task);
    });
    if (popup) defer(() => dismissOverlay(popup));
    this.session.deferFilterReset(() => this.input.value(), defer, task => this.clearFilter(task));
  }

  resize({ width }, cx) {
    width = Math.floor(width / (settings().zoom || 1));
    if (width === this.width) return;
    this.width = width;
    cx.notify();
  }

  resizeDiagramViewport({ width, height }, cx) {
    const zoom = this.diagramInputScale = settings().zoom || 1;
    if (this.lightbox.setCanvasSize({ width: width / zoom, height: height / zoom })) cx.notify();
  }

  startWindowResize(edge, event, cx) {
    cx.stop_propagation();
    this.lightboxFocus.focus();
    this.lightbox.startResize(edge, this.diagramPoint(event.position));
  }

  moveWindowResize(event, cx) {
    const { changed, finished } = this.lightbox.moveResize(
      this.diagramPoint(event.position), event.pressed_button === 'left', this.windowViewport);
    if (finished) saveLightboxWindowSize(finished);
    if (changed) cx.notify();
  }

  finishWindowResize() {
    const size = this.lightbox.finishResize();
    if (size) saveLightboxWindowSize(size);
  }

  measureRaster({ width, height }, cx) {
    const zoom = settings().zoom || 1;
    width = Math.max(1, Math.floor(width / zoom)); height = Math.max(1, Math.floor(height / zoom));
    if (width === this.rasterViewport.width && height === this.rasterViewport.height) return;
    this.rasterViewport = { width, height };
    cx.notify();
  }

  setRasterZoom(cx, action, amount) {
    const f = this.session.file, asset = f?.content?.image;
    if (asset && f.rasterZoom?.change(action, asset, this.rasterViewport, amount)) cx.notify();
  }

  setPreviewZoom(cx, action, amount) {
    const before = this.session.previewZoom;
    const next = this.session.zoomPreview(action, amount);
    if (next === before) return;
    savePreviewZoom(next);
    cx.notify();
  }

  diagramPoint(point) {
    if (point) return { x: point.x / this.diagramInputScale, y: point.y / this.diagramInputScale };
  }

  setLightboxZoom(cx, action, amount, anchor) {
    if (this.lightbox.zoom(action, amount, this.diagramPoint(anchor))) cx.notify();
  }

  clearFilter(cx) {
    this.session.setFilter('', hostScope(cx));
    if (this.input.value()) this.input.set_value('');
    this.input.blur();
    cx.notify();
  }

  choose(row, cx) {
    const host = this.host(cx);
    if (row.dir) this.session.toggleFolder(row.path, host);
    else {
      this.input.blur();
      this.session.open(row.path, host);
      if (imagePreview(this.session.file)) this.imageFocus.focus();
    }
    cx.notify();
  }

  back(cx) {
    dismissOverlay(this.popup);
    this.popup = null;
    this.session.back();
    this.editor?.blur();
    cx.notify();
  }

  toggleView(cx) {
    dismissOverlay(this.popup);
    this.popup = null;
    this.editor?.blur();
    this.session.toggleView(this.host(cx));
    if (imagePreview(this.session.file)) this.imageFocus.focus();
    cx.notify();
  }

  editorRange() {
    const f = this.session.file;
    return f?.mode === 'source' && this.editorFor === f && this.editorContent === f.content ? this.editor?.selected_range() : null;
  }

  syncEditor(cx, t) {
    const f = this.session.file, content = f?.mode === 'source' && f.content?.text != null ? f.content : null;
    const syntax = { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4,
      type: t.ansi3, number: t.ansi1, constant: t.ansi6 };
    const font = settings(), style = JSON.stringify([syntax, font.font_family, font.font_size]);
    if (content === this.editorContent && (!content || style === this.editorStyle)) return;
    if (this.editorJob) return;
    this.editorJob = true;
    cx.spawn(async cx => {
      await cx.sleep(1);
      this.editorJob = false;
      if (f !== this.session.file || (content && (f.content !== content || f.mode !== 'source'))) { cx.notify(); return; }
      if (content && this.editorFor === f && this.editor && style === this.editorStyle) {
        this.editor.set_value(content.editorText);
      } else {
        const range = this.editorRange();
        this.editor?.release();
        this.editor = content ? EditorState.new({ value: content.editorText, language: content.syntax,
          readonly: true, soft_wrap: f.markdown, syntax, font_family: font.font_family, font_size: font.font_size }) : null;
        if (range && this.editor) this.editor.set_selected_range(range);
      }
      this.editorContent = content;
      this.editorFor = f;
      this.editorStyle = style;
      this.codeFont = font.font_family;
      this.codeSize = font.font_size;
      cx.notify();
    });
  }

  trackSelection(body, file) {
    const settle = cx => cx.spawn(async cx => {
      await cx.sleep(1); // Let native TextView/Editor deliver the final pointer selection.
      if (this.session.file !== file || this.dragFile !== file) return;
      this.dragFile = null;
      const host = hostScope(cx);
      if (file.mode === 'source') this.session.selectSource(this.editorRange(), host);
      this.session.holdSelection(false, host);
    });
    body.on_mouse_down('left', (_e, cx) => {
      this.dragFile = file;
      this.session.holdSelection(true, hostScope(cx));
    }).on_mouse_move((e, cx) => {
      if (e.pressed_button === 'left' && this.dragFile !== file) {
        this.dragFile = file;
        this.session.holdSelection(true, this.host(cx));
      }
    }).on_window_mouse_up('left', (_e, cx) => {
      if (this.dragFile === file) settle(cx);
    }).on_window_mouse_move((e, cx) => {
      if (this.dragFile === file && e.pressed_button !== 'left') settle(cx);
    });
  }

  previewSelection(file, block, selected, cx) {
    const event = {};
    this.selectionEvents ??= new WeakMap();
    this.selectionEvents.set(block, event);
    const update = cx => {
      if (this.selectionEvents.get(block) !== event || this.session.file !== file || file.mode !== 'preview') return;
      const popup = this.session.selectPreview(file, block, selected, hostScope(cx));
      if (!selected && this.popupBlock !== block) return;
      dismissOverlay(this.popup);
      this.popupBlock = popup ? block : null;
      this.popup = popup ? showOverlay('popup', { overlayMode: 'selection-popup', reference: popup.reference }, popup.position) : null;
    };
    if (selected) update(cx);
    else cx.spawn(async cx => {
      // Native mouse-down clears a TextView before a header/popup click is delivered.
      // Keep the settled snapshot through that gesture, then flush any disk update.
      await cx.sleep(180);
      update(cx);
    });
  }

  send(cx, action, block) {
    const host = hostScope(cx);
    if (!block && this.session.file?.mode === 'source') this.session.selectSource(this.editorRange(), host);
    this.session.dispatch(host, action, this.session.reference(block));
  }

  zoom(block) {
    showOverlay('window', { overlayMode: 'lightbox', source: block.source, path: this.session.file.path,
      startLine: block.startLine, endLine: block.endLine, previewAsset: this.session.lightboxSeed(block) });
  }

  openInlineImage(file, block, cx) {
    const options = this.session.inlineViewer(file, block, this.host(cx));
    if (options) showOverlay('window', options);
  }

  openImageViewer(file, cx) {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const link = this.session.linkImageViewer(token, file, this.host(cx));
    if (link) showOverlay('window', { overlayMode: 'lightbox', path: file.path, imageAsset: file.content.image, imageNavigation: link });
  }

  stepImage(direction, cx) {
    const stepped = this.lightbox ? this.lightbox.step(direction, hostScope(cx))
      : this.session.stepImage(direction, this.host(cx));
    if (stepped) {
      (this.lightboxFocus ?? this.imageFocus).focus();
      cx.notify();
    }
  }

  imageKey(event, cx) {
    const direction = arrowDirection(event.key), m = event.modifiers;
    if (!direction || m.control || m.alt || m.shift || m.platform || this.filterFocused ||
        !this.imageFocus.is_focused() || !imagePreview(this.session.file)) return;
    cx.stop_propagation();
    this.stepImage(direction, cx);
  }

  imageBackdrop() { return { mode: imageBackdrop.get(), dark: settings().dark !== false }; }

  cycleImageBackdrop(cx) {
    this.lightboxFocus?.focus();
    imageBackdrop.cycle();
    cx.notify();
  }

  overlay(cx, t) {
    const p = this.options;
    const close = () => dismissOverlay(p.overlay);
    if (p.overlayMode === 'selection-popup') {
      const send = action => (_e, cx) => { dispatchReference(hostScope(cx), p.reference, action); close(); };
      return h_flex().w_full().h(38).items_center().justify_center().px(6).gap(5).bg(t.popover)
        .child(button('selection-insert', 'Insert into terminal', t, send('insert'), true, true))
        .child(button('selection-copy', 'Copy', t, send('copy'), false, true))
        .child(button('selection-close', '×', t, close, false, true));
    }
    this.diagramInputScale = settings().zoom || 1;
    this.windowViewport = appViewport(this.diagramInputScale);
    this.lightbox.sizeWindow(this.windowViewport);
    if (this.lightbox.hasPolling && !checking()) {
      if (window()?.visible === false) this.stopPolling();
      else this.startPolling(cx);
    }
    const host = hostScope(cx);
    this.lightbox.prepare(host);
    const state = this.lightbox.view(host);
    const backdrop = state.showBackdrop ? this.imageBackdrop() : null;
    const { width, height } = state.windowSize;
    const adjust = action => (_e, cx) => { this.lightboxFocus.focus(); this.setLightboxZoom(cx, action); };
    const root = v_flex().id('diagram-lightbox').relative().w(width).h(height).flex_none().overflow_hidden()
      .bg(t.background).text_color(t.foreground).track_focus(this.lightboxFocus)
      .on_key_down((event, cx) => {
        if (event.key !== 'escape' && !this.lightboxFocus.is_focused()) return;
        const outcome = this.lightbox.handleKey(event, hostScope(cx));
        if (!outcome) return;
        cx.stop_propagation();
        if (outcome === 'close') close();
        else { this.lightboxFocus.focus(); cx.notify(); }
      })
      .on_window_mouse_move((event, cx) => this.moveWindowResize(event, cx))
      .on_window_mouse_up('left', () => this.finishWindowResize())
      .child(h_flex().id('lightbox-titlebar').h(LIGHTBOX_HEADER).px(state.compact ? 6 : 13).gap(state.compact ? 3 : 6).flex_none().items_center().bg(t.raised)
        .cursor_move().on_mouse_down('left', () => this.lightboxFocus.focus())
        .when(Boolean(state.title), el => el.child(div().font_semibold().min_w(0).truncate().child(state.title)))
        .child(label(state.subtitle, t).flex_1().min_w(0).truncate())
        .when(Boolean(state.navigation), el => el.child(navigationButtons(this, 'viewer-nav', state.navigation, t, true)))
        .child(button('lightbox-zoom-out', '−', t, adjust('out'), false, true))
        .child(button('lightbox-zoom-fit', state.compact ? `${state.percent}%` : `${state.percent}% · Fit`, t, adjust('fit'), state.isFit, true))
        .child(button('lightbox-zoom-in', '+', t, adjust('in'), false, true))
        .child(button('lightbox-zoom-reset', '100%', t, adjust('reset'), false, true))
        .when(Boolean(backdrop), el => el.child(backdropButton(this, 'lightbox-backdrop', backdrop, t, true)))
        .child(button('lightbox-close', state.compact ? '×' : 'Close  Esc', t, close, false, true)))
      .child(lightboxCanvas(this, state, t, backdrop));
    return lightboxResizeHandles(root, this, t, LIGHTBOX_HEADER);
  }

  render(cx) {
    const t = theme();
    if (this.options.overlayMode) return this.overlay(cx, t);
    if (!checking()) {
      this.syncLocation(cx);
      this.session.syncImageViewer(this.host(cx));
      if (window()?.visible === false) this.stopPolling();
      else this.startPolling(cx);
      this.session.prepareGraphics(hostScope(cx));
      this.syncEditor(cx, t);
    }
    return panel(this, t, this.options.bare === true);
  }
}
