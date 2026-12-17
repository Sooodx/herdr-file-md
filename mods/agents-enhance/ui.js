import { div, image, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';

const CHROME_ICONS = 'mods/workspace-chrome';

function chromeIcon(name, size) {
  return svg(`${CHROME_ICONS}/${name}.svg`).size(size).flex_none();
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function statusMark(t, status, compact = false) {
  if (status === 'blocked') {
    return h_flex()
      .h(18)
      .px(compact ? 4 : 6)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(5)
      .bg(t.blocked + '26')
      .text_color(t.blocked)
      .text_size(10.5)
      .font_semibold()
      .child(compact ? '!' : 'Needs you');
  }
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === 'working') {
    return slot.child(chromeIcon('spinner', 12).text_color(t.working).spin(900));
  }
  const dot = div().size(7).rounded_full();
  if (status === 'idle') return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === 'done' ? slot.child(dot.bg(t.done)) : slot;
}

function idBadge(id, t, monoFont, { focused = false, muted = false, compact = false } = {}) {
  const badge = h_flex()
    .h(compact ? 16 : 18)
    .px(compact ? 4 : 5)
    .rounded(4)
    .flex_none()
    .items_center()
    .justify_center()
    .whitespace_nowrap()
    .bg(focused ? t.background : t.raised)
    .border_1()
    .border_color(focused ? t.input : t.border)
    .text_size(compact ? 10 : 11)
    .font_medium()
    .text_color(focused ? t.foreground : muted ? t.muted : t.foreground)
    .child(id);
  return monoFont ? badge.font_family(monoFont) : badge;
}

function headingButton(t, id, glyph, label, onClick) {
  return h_flex()
    .id(id)
    .size(26)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(7)
    .text_color(t.dim)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .tooltip(label)
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click(onClick)
    .child(chromeIcon(glyph, 15));
}

function agentsHeading(t, model, grouped, onOpenSort) {
  const title = h_flex()
    .gap(6)
    .items_center()
    .child('Agents')
    .when(model.totalCount > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(model.totalCount))))
    .when(model.blockedCount > 0, el =>
      el.child(div().text_color(t.blocked).child(`${model.blockedCount} ${model.blockedCount === 1 ? 'needs' : 'need'} you`)),
    );
  const sortButton = headingButton(
    t,
    'agents-enhance-sort',
    grouped ? 'layers' : 'clock',
    `Sort agents: ${grouped ? 'Grouped by space' : 'Priority'}`,
    onOpenSort,
  );
  return h_flex()
    .h(30)
    .flex_none()
    .px(8)
    .mx(8)
    .mt(6)
    .items_center()
    .justify_between()
    .text_size(11.5)
    .font_medium()
    .text_color(t.dim)
    .child(title)
    .child(sortButton);
}

function sectionHeader(t, section, byPriority, onToggle) {
  return h_flex()
    .id(`agent-section-${section.id}`)
    .mt(4)
    .h(26)
    .px(8)
    .gap(7)
    .flex_none()
    .items_center()
    .text_size(11.5)
    .text_color(section.idle ? t.muted : t[section.state] ?? t.dim)
    .child(div().font_medium().truncate().child(section.label))
    .when(byPriority || !section.open, el => el.child(div().text_color(t.dim).child(String(section.count))))
    .rounded(7)
    .hover(s => s.bg(t.hover))
    .cursor_pointer()
    .on_click((_e, cx) => onToggle(section, cx))
    .child(div().flex_1())
    .when(!section.open && !byPriority && section.topStatus && section.topStatus !== 'idle', el =>
      el.child(statusMark(t, section.topStatus, true)),
    )
    .when(!section.open || section.idle, el =>
      el.child(chromeIcon(`chevron-${section.open ? 'down' : 'right'}`, 13).text_color(t.dim)),
    );
}

function agentRow(t, item, rowContext, actions) {
  const {
    agent,
    id,
    title,
    detail,
    showSpaceTitle,
    idle,
    duration,
    tooltip,
    helpers,
    helpersFolded,
    helpersForced,
    helpersTopStatus,
  } = item;
  const { monoFont, byPriority, hovered } = rowContext;
  const { onHover, onFocus, onToggleHelpers, onTogglePin } = actions;
  const pic = appIcon(agent.program, 15, t);
  const isHovered = hovered === id;
  const toggleHelpers = (_e, cx) => {
    cx.stop_propagation();
    onToggleHelpers(id, !helpersFolded, cx);
  };

  return h_flex()
    .id(`agent-${id}`)
    .h(30)
    .px(8)
    .gap(6)
    .rounded(7)
    .flex_none()
    .items_center()
    .when(agent.focused, el => el.bg(t.selected))
    .hover(s => s.bg(t.hover))
    .cursor_pointer()
    .tooltip(tooltip)
    .on_hover((over, cx) => onHover(id, over, cx))
    .on_click(() => onFocus(agent))
    .when(Boolean(pic), el =>
      el.child(
        div()
          .id(`agent-icon-${id}`)
          .flex_none()
          .child(pic)
          .when(helpers.length > 0 && !helpersForced, iconEl => iconEl.on_click(toggleHelpers)),
      ),
    )
    .child(idBadge(id, t, monoFont, { focused: agent.focused, muted: idle }))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(4)
        .child(
          div()
            .min_w(0)
            .max_w(showSpaceTitle && detail ? 96 : 200)
            .truncate()
            .text_color(idle ? t.muted : t.foreground)
            .child(title),
        )
        .when(showSpaceTitle && Boolean(detail), el =>
          el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`)),
        ),
    )
    .when(helpers.length > 0, el =>
      el.child(
        h_flex()
          .id(`helper-fold-${id}`)
          .gap(2)
          .flex_none()
          .items_center()
          .text_size(11.5)
          .text_color(helpersFolded ? t[helpersTopStatus] ?? t.dim : t.dim)
          .when(!helpersForced, btn =>
            btn
              .h(18)
              .px(3)
              .rounded(4)
              .cursor_pointer()
              .hover(s => s.bg(t.hover).text_color(t.foreground))
              .on_click(toggleHelpers)
              .tooltip(helpersFolded ? 'Show helpers' : 'Hide helpers'),
          )
          .child(chromeIcon(`chevron-${helpersFolded ? 'right' : 'down'}`, 11))
          .when(helpersFolded, btn => btn.child(String(helpers.length))),
      ),
    )
    .when(isHovered, el =>
      el.child(
        div()
          .id(`pin-${id}`)
          .p(2)
          .rounded(4)
          .flex_none()
          .text_color(t.dim)
          .cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(agent.pinned ? 'Unpin' : 'Pin to the top')
          .on_click((_e, cx) => {
            cx.stop_propagation();
            onTogglePin(agent, cx);
          })
          .child(chromeIcon(agent.pinned ? 'pin-off' : 'pin', 13)),
      ),
    )
    .when(!isHovered, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration)))
    .child(statusMark(t, agent.status, byPriority && !agent.pinned));
}

function helperRow(t, parentId, helper, rowContext, onOpenHelper) {
  const { monoFont, byPriority } = rowContext;
  const pic = appIcon(helper.terminal.program, 14, t);
  return h_flex()
    .id(`helper-${parentId}-${helper.id}`)
    .h(26)
    .pl(24)
    .pr(8)
    .rounded(7)
    .flex_none()
    .items_center()
    .when(helper.shown, el => el.bg(t.selected))
    .hover(s => s.bg(t.hover))
    .cursor_pointer()
    .tooltip(helper.tooltip)
    .on_click(() => onOpenHelper(helper))
    .children(
      helper.lines.map(line =>
        div()
          .self_start()
          .mt(-4)
          .w(9)
          .h(17)
          .mr(4)
          .flex_none()
          .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
          .when(line === '└' || line === '├', el => el.border_b(1.5).rounded_bl(6)),
      ),
    )
    .when(Boolean(pic), el => el.child(div().mr(6).flex_none().child(pic)))
    .child(idBadge(helper.id, t, monoFont, { focused: helper.shown, muted: !helper.shown, compact: true }).mr(6))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_color(helper.shown ? t.foreground : t.muted)
        .child(helper.label),
    )
    .child(statusMark(t, helper.status, byPriority));
}

function railRow(t, item, onFocus) {
  const { agent, id, index, tooltip } = item;
  return h_flex()
    .flex_none()
    .justify_center()
    .child(
      h_flex()
        .id(`agent-${id}`)
        .w(36)
        .h(26)
        .px(1)
        .gap(3)
        .rounded(6)
        .flex_none()
        .items_center()
        .when(agent.focused, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover))
        .cursor_pointer()
        .tooltip(tooltip)
        .on_click(() => onFocus(agent))
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .justify_end()
            .child(
              appIcon(agent.program, 15, t) ??
                div()
                  .text_color(agent.focused ? t.foreground : t.muted)
                  .child(String(index + 1)),
            ),
        )
        .child(statusMark(t, agent.status, true)),
    );
}

function railRows(t, items, byPriority, onFocus) {
  const rows = [];
  let sawActive = false;
  let divided = false;
  for (const item of items) {
    if (byPriority && !divided && sawActive && item.idle) {
      divided = true;
      rows.push(
        h_flex()
          .flex_none()
          .justify_center()
          .my(3)
          .child(div().w(20).h(1).bg(t.border)),
      );
    }
    if (!item.idle) sawActive = true;
    rows.push(railRow(t, item, onFocus));
  }
  return rows;
}

export function renderAgentsPanel(t, model, view, actions) {
  const { narrow, grouped, monoFont, hovered } = view;
  const rowContext = { monoFont, byPriority: model.byPriority, hovered };

  const rows = narrow
    ? railRows(t, model.railItems, model.byPriority, actions.onFocus)
    : model.sections.flatMap(section => [
        sectionHeader(t, section, model.byPriority, actions.onToggleSection),
        ...section.items.flatMap(item => [
          agentRow(t, item, rowContext, actions),
          ...(item.helpersFolded
            ? []
            : item.helpers.map(helper => helperRow(t, item.id, helper, rowContext, actions.onOpenHelper))),
        ]),
      ]);

  return v_flex()
    .size_full()
    .min_h(0)
    .text_size(13)
    .on_window_mouse_move((e, cx) => actions.onWindowMouseMove(e, cx))
    .on_window_mouse_up('left', (e, cx) => actions.onWindowMouseUp(e, cx))
    .when(!narrow, el => el.child(agentsHeading(t, model, grouped, actions.onOpenSort)))
    .when(!narrow && model.totalCount === 0, el =>
      el.child(
        div()
          .px(16)
          .text_size(12)
          .line_height('18px')
          .text_color(t.dim)
          .tooltip('Older versions and agents inside tmux may not report it.')
          .child('Agents show up here once they report their status.'),
      ),
    )
    .child(
      v_flex()
        .id('agents-enhance-list')
        .flex_1()
        .min_h(0)
        .px(narrow ? 0 : 8)
        .when(narrow, el => el.mt(8).pt(2).gap(2))
        .overflow_y_scrollbar()
        .mode('hover')
        .children(rows),
    )
    .when(narrow, el =>
      el.child(
        h_flex()
          .h(28)
          .flex_none()
          .items_center()
          .justify_center()
          .child(
            h_flex()
              .id('agents-enhance-expand')
              .w(32)
              .h(22)
              .rounded(6)
              .items_center()
              .justify_center()
              .text_color(t.dim)
              .hover(s => s.bg(t.hover).text_color(t.foreground))
              .cursor_pointer()
              .tooltip('Expand sidebar')
              .on_click(actions.onExpandSidebar)
              .child('»'),
          ),
      ),
    );
}
