// A tab strip for a layout `stack`: props { stack: "<stack id>", tabs: [{ id, label, icon? }] }.
// Shows which child is active (from layout()) and switches with layout.select.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, props, run, theme } from "herdr";

function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

export default class PanelTabs extends View {
  render() {
    const t = theme(), { stack, tabs = [] } = props() ?? {};
    const active = find(layout(), stack)?.active ?? tabs[0]?.id;
    return h_flex().id("panel-tabs").size_full().px(4).gap(4).items_center()
      .children(tabs.map((tab) => {
        const on = tab.id === active;
        return h_flex().id(`panel-tab-${tab.id}`).h(26).px(10).gap(6).items_center().rounded(7).cursor_pointer()
          .text_size(12).bg(on ? t.selected : t.canvas).text_color(on ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => { if (!on) run("layout.select", { stack, child: tab.id }); })
          .when(Boolean(tab.icon), (el) => el.child(svg(tab.icon).size(14)))
          .child(tab.label);
      }));
  }
}
