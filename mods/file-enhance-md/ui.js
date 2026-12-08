import { div, image, svg } from 'gpui-kit';
import { Editor, h_flex, Input, Scrollbar, TextView, v_flex } from 'gpui-base';
import { fenced } from './core/reference.js';

const icons = 'mods/file-enhance-md';
export const label = (text, t) => div().text_size(12).text_color(t.muted).child(text);
export function button(id, text, t, click, primary = false, onPress = false) {
  const control = h_flex().id(id).h(24).px(7).flex_none().items_center().justify_center().rounded(5).text_size(11.5)
    .bg(primary ? t.raised : t.surface).text_color(primary ? t.foreground : t.muted)
    .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).child(text);
  // Popup actions must run before a TextView clears its selection; floating
  // window controls also stop the press so Herdr doesn't start moving them.
  return onPress ? control.on_mouse_down('left', (e, cx) => { cx.stop_propagation(); click(e, cx); }) : control.on_click(click);
}

function scrollbars(container, id, horizontal = false) {
  container.child(Scrollbar.vertical(id).absolute().inset_0());
  if (horizontal) container.child(Scrollbar.horizontal(id).absolute().inset_0());
  return container;
}

function wheelScale(event) {
  const delta = event.delta_lines ? event.delta_lines.y * 24 : event.delta.y;
  return Math.exp(Math.max(-96, Math.min(96, delta)) * 0.006);
}

function zoomGestures(el, change, { requireModifier = true, anchor = false } = {}) {
  return el.on_scroll_wheel((event, cx) => {
    if (requireModifier && !event.modifiers.control && !event.modifiers.platform) return;
    const scale = wheelScale(event);
    if (scale === 1) return;
    cx.stop_propagation();
    change(cx, 'scale', scale, anchor ? localPoint(event) : undefined);
  }).on_pinch((event, cx) => {
    if (!event.delta || event.touch_phase === 'cancelled') return;
    cx.stop_propagation();
    change(cx, 'scale', 1 + event.delta, anchor ? localPoint(event) : undefined);
  });
}

function treeRow(row, t, click) {
  const { path, name, depth, dir, open, mark } = row;
  const markColor = mark === 'A' ? t.ansi2 : mark === 'D' || mark === 'U' ? t.ansi1 : t.blocked;
  return h_flex().id(`entry-${path}`).h(27).flex_none().pl(7 + (depth ? depth * 16 : 0)).pr(7).gap(6)
    .items_center().rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
    .on_mouse_down('left', (e, cx) => { cx.stop_propagation(); click(e, cx); })
    .when(depth !== undefined, el => el.child(dir ? svg(`${icons}/chevron-${open ? 'down' : 'right'}.svg`).size(11).flex_none().text_color(t.dim) : div().w(11).flex_none()))
    .child(svg(`${icons}/${dir ? 'folder' : 'file'}.svg`).size(13).flex_none().text_color(t.muted))
    .child(div().flex_1().min_w(0).truncate().child(name))
    .when(Boolean(mark), el => el.child(div().text_size(11).text_color(markColor).child(mark)));
}

export function browser(view, t) {
  const state = view.session.browser();
  return v_flex().flex_1().min_h(0)
    .child(h_flex().id('filter-area').mx(8).mb(4).gap(4).items_center().flex_none()
      .on_key_down((e, cx) => { if (e.key === 'escape' && view.filterFocused) { cx.stop_propagation(); view.clearFilter(cx); } })
      .child(Input.new(view.input).h(27).px(8).flex_1().min_w(0).rounded(5).text_size(12).bg(t.background)
        .text_color(t.foreground).border_1().border_color(view.filterFocused ? t.accent : t.border))
      .when(Boolean(view.session.context?.query), el => el.child(button('filter-clear', '×', t, (_e, cx) => view.clearFilter(cx)))))
    .child(scrollbars(div().relative().flex_1().min_h(0).min_w(0)
      .child(v_flex().id('file-list').absolute().inset_0().overflow_y_scroll().px(6).pb(6)
        .children(state.rows.map(row => treeRow(row, t, (_e, cx) => view.choose(row, cx))))
        .when(Boolean(state.error) || !state.rows.length, el => el.child(label(state.error || state.message, t).p(8)))
        .when(Boolean(state.limited), el => el.child(label('File list limited to 500 per folder and 5,000 total.', t).p(8)))), 'file-list'));
}

function metadata(frontmatter, t, zoom) {
  const items = frontmatter.fields.slice(0, 5);
  const summary = items.map(({ key, value }) => `${key}: ${value}`).join('  ·  ') + (frontmatter.fields.length > items.length ? '  ·  …' : '');
  return h_flex().h(Math.max(22, 28 * zoom)).flex_none().rounded(5).bg(t.raised).px(8).gap(8).items_center()
    .child(div().text_size(10 * zoom).font_semibold().text_color(t.accent).flex_none().child('YAML'))
    .child(label(summary || 'Frontmatter', t).text_size(12 * zoom).min_w(0).truncate());
}

export function graphicImage(asset, scale) {
  return image(asset.path).w(Math.max(1, Math.round(asset.width * scale))).h(Math.max(1, Math.round(asset.height * scale))).flex_none();
}

function diagramLayout(asset, width, zoom) {
  if (asset?.status !== 'graphic') return { width, scale: 1 };
  const scale = Math.min(Math.max(1, width - 16) / asset.width, 220 / asset.height, 1.16) * zoom;
  return { width: Math.max(width, Math.ceil(asset.width * scale) + 16), scale };
}

function diagram(view, f, block, t, width, zoom, fontSize) {
  const asset = f.graphics.get(block.id), sourceMode = f.diagramMode.has(block.id);
  const ready = asset?.status === 'graphic';
  const layout = diagramLayout(sourceMode ? null : asset, width, zoom);
  return v_flex().flex_none().w(layout.width).min_w(0).rounded(7).border_1().border_color(t.border).bg(t.background).overflow_hidden()
    .child(div().w_full().bg(t.raised).child(h_flex().w(width).h(33).px(7).gap(4).items_center()
      .child(label(asset?.title ?? 'Mermaid', t).font_medium().flex_1().min_w(0).truncate())
      .child(button(`diagram-ref-${block.id}`, 'Reference', t, (_e, cx) => view.send(cx, 'insert', block)))
      .child(button(`diagram-copy-${block.id}`, 'Copy', t, (_e, cx) => view.send(cx, 'copy', block)))
      .when(ready, el => el.child(button(`diagram-mode-${block.id}`, sourceMode ? 'Graphic' : 'Source', t, (_e, cx) => {
        view.session.toggleDiagram(block.id); cx.notify();
      })))))
    .when(!asset || asset.notice, el => el.child(label(asset?.notice ?? 'Rendering Mermaid…', t).px(8).py(6)))
    .when(sourceMode || asset?.status === 'fallback', el => el.child(div().px(8).py(4).min_w(0).text_size(fontSize)
      .child(TextView.markdown(`diagram-code-${block.id}`, fenced(block.source, 'mermaid')).text_size(fontSize).raw_html(false))))
    .when(ready && !sourceMode, el => el.child(h_flex().id(`diagram-zoom-${block.id}`).w_full().py(4).justify_center()
      .cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => view.zoom(block, cx))
      .child(graphicImage(asset, layout.scale))));
}

export function fileBody(view, f, t) {
  if (!f.content || f.content.error) return label(f.content?.error ?? 'Loading file…', t).p(12);
  const body = div().id('file-body').flex_1().min_h(0).relative();
  view.trackSelection(body, f);
  if (f.mode === 'source') return body.child(div().absolute().inset_0().child(view.editorFor === f && view.editor
    ? Editor.new(view.editor).size_full().font_family(view.codeFont).text_size(view.codeSize)
    : label('Opening Source View…', t).p(12)));
  const { frontmatter, blocks } = f.content.document;
  const id = `preview-${f.path}`, scale = view.session.previewZoom / 100;
  const width = Math.max(1, view.width - 24), fontSize = 13 * scale;
  const wide = blocks.some(block => block.kind === 'diagram' && !f.diagramMode.has(block.id) &&
    diagramLayout(f.graphics.get(block.id), width, scale).width > width);
  const viewport = v_flex().id(id).absolute().inset_0();
  const content = zoomGestures((wide ? viewport.overflow_scroll() : viewport.overflow_y_scroll()).px(11).pt(6).pb(14)
    .items_start().gap(10).text_size(fontSize), (cx, action, amount) => view.setPreviewZoom(cx, action, amount))
    .when(Boolean(frontmatter), el => el.child(metadata(frontmatter, t, scale).w(width)))
    .when(!blocks.length && !frontmatter, el => el.child(label('Empty Markdown file', t)))
    .children(blocks.map(block => block.kind === 'diagram' ? diagram(view, f, block, t, width, scale, fontSize)
      : div().w(width).flex_none().min_w(0).text_size(fontSize).child(TextView.markdown(`preview-${f.path}-${block.id}`, block.text)
        .text_size(fontSize).raw_html(false).selectable(true).on_selection_change((s, cx) => view.previewSelection(f, block, s, cx)))));
  return scrollbars(body.child(content), id, wide);
}

function localPoint(event) {
  return event.local_position ?? (event.bounds && { x: event.position.x - event.bounds.x, y: event.position.y - event.bounds.y });
}

export function lightboxCanvas(view, asset, t) {
  const lb = view.lightbox;
  const ready = asset?.status === 'graphic';
  const canvas = div().id('lightbox-canvas').relative().flex_1().min_h(0).min_w(0).overflow_hidden()
    .on_size_change((size, cx) => view.resizeDiagramViewport(size, cx))
    .on_mouse_down('left', (event, cx) => {
      cx.stop_propagation();
      view.lightboxFocus.focus();
      if (!ready) return;
      if (event.click_count === 2) view.setLightboxZoom(cx, 'fit');
      else { lb.startDrag(view.diagramPoint(event.position)); cx.notify(); }
    });
  if (!ready) return canvas.child(v_flex().size_full().items_center().justify_center()
    .child(label(asset?.notice ?? 'Rendering Mermaid…', t)));
  const { x, y, width, height } = lb.transform(asset, view.diagramViewport);
  const draw = a => image(a.path).absolute().left(x).top(y).w(width).h(height);
  const preview = lb.state.preview;
  // Leave the small raster under the upgraded one in case native decode takes
  // another frame. Both share the exact same transform and opaque background.
  if (preview && preview.path !== asset.path) canvas.child(draw(preview));
  canvas.child(draw(asset));
  zoomGestures(
    (lb.drag ? canvas.cursor_grabbing() : canvas.cursor_grab())
      .on_window_mouse_move((event, cx) => {
        if (lb.moveDrag(view.diagramPoint(event.position), event.pressed_button === 'left')) cx.notify();
      }).on_window_mouse_up('left', (_event, cx) => {
        if (lb.endDrag()) cx.notify();
      }),
    (cx, action, amount, point) => view.setLightboxZoom(cx, action, amount, point),
    { requireModifier: false, anchor: true },
  );
  return canvas;
}

export function lightboxResizeHandles(root, view, t, headerHeight) {
  const grip = edge => div().id(`lightbox-resize-${edge}`).absolute()
    .on_mouse_down('left', (event, cx) => view.startWindowResize(edge, event, cx));
  return root
    .child(grip('right').top(headerHeight).right(0).bottom(18).w(7).cursor_col_resize())
    .child(grip('bottom').left(0).right(18).bottom(0).h(7).cursor_row_resize())
    .child(grip('corner').right(0).bottom(0).size(18).cursor_nwse_resize().bg(t.raised).p(3)
      .hover(s => s.bg(t.hover)).child(svg(`${icons}/resize.svg`).size(12).text_color(t.muted)));
}

function previewZoomButtons(view, t) {
  const adjust = action => (_e, cx) => view.setPreviewZoom(cx, action);
  return h_flex().flex_none().items_center().gap(2)
    .child(button('preview-zoom-out', '−', t, adjust('out')))
    .child(button('preview-zoom-reset', `${Math.round(view.session.previewZoom)}%`, t, adjust('reset')))
    .child(button('preview-zoom-in', '+', t, adjust('in')));
}

export function panel(view, t, bare) {
  const f = view.session.file, root = view.session.context?.cwd;
  const preview = f?.mode === 'preview', compact = view.width < 320;
  return v_flex().id('file-enhance-md').size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
    .on_size_change((size, cx) => view.resize(size, cx))
    .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
    .child(h_flex().h(bare ? 32 : 42).flex_none().px(bare ? 11 : 14).gap(7).items_center()
      .when(bare, el => el.text_size(12.5)).when(!bare, el => el.border_b(1).border_color(t.border))
      .when(Boolean(f), el => el.child(button('files-back', '←', t, (_e, cx) => view.back(cx))))
      .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child('Files'))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim)
        .child(f?.path ?? root?.split(/[\\/]/).filter(Boolean).at(-1) ?? '')))
    .child(f ? v_flex().flex_1().min_h(0)
      .child(v_flex().flex_none().border_b(1).border_color(t.border)
        .child(h_flex().h(31).flex_none().px(9).gap(4).items_center()
          .child(f.markdown ? button('file-view', preview ? 'Source View' : 'Preview', t, (_e, cx) => view.toggleView(cx)) : label('Source View', t).truncate())
          .when(preview && !compact, el => el.child(previewZoomButtons(view, t)))
          .child(div().flex_1().min_w(0))
          .child(button('file-reference', 'Reference', t, (_e, cx) => view.send(cx, 'insert'), true, true))
          .child(button('file-copy', 'Copy', t, (_e, cx) => view.send(cx, 'copy'), false, true)))
        .when(preview && compact, el => el.child(h_flex().h(28).px(9).items_center().child(previewZoomButtons(view, t)))))
      .when(Boolean(f.content?.truncated), el => el.child(label('Preview limited to the first 400,000 characters.', t).px(11).py(4)))
      .child(fileBody(view, f, t)) : browser(view, t));
}