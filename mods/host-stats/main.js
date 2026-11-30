// Host stats: CPU, memory, disk and GPU of the machine the active space runs on
// (this computer, or a remote one from `hc machine ls`). probe.sh runs there with sh
// every few seconds; anything it can't measure shows as "—".
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, exec, readTextFile, appHome, theme, checking, props, run } from "herdr";

const EVERY_MS = 5000;
const HISTORY = 60; // samples kept per metric: 5 minutes
const BASE_PX = 150, CHART_PX = 52; // block height closed / extra when a chart is open
const GB = 1024 ** 3;

const machine = () => spaces().find((s) => s.active)?.machine ?? null;

function parse(stdout) {
  const out = {};
  for (const line of stdout.split("\n")) {
    const i = line.indexOf(" ");
    if (i < 1) continue;
    const k = line.slice(0, i), v = line.slice(i + 1).trim();
    out[k] = k === "host" || k === "os" || k === "gpuname" ? v : Number(v);
  }
  return out;
}

const pct = (used, total) => (total > 0 && used >= 0 ? (100 * used) / total : null);
const gb = (n) => (n >= 100 * GB ? (n / GB).toFixed(0) : (n / GB).toFixed(1));
// "Apple M4 Max" -> "M4 Max", "NVIDIA GeForce RTX 4090" -> "RTX 4090".
const shortGpu = (name) => name?.replace(/^(Apple|NVIDIA( GeForce)?|AMD( Radeon)?|Intel(\(R\))?)\s+/i, "");
const tb = (n) => (n >= 1024 * GB ? `${(n / (1024 * GB)).toFixed(1)} TB` : `${gb(n)} GB`);

export default class HostStats extends View {
  init(_props, cx) {
    this.stats = {}; // machine key -> parsed probe output
    this.history = {}; // machine key -> { CPU: [..%], MEM: [..], DISK: [..], GPU: [..] }
    // The metric whose chart shows: the layout's props.open, else the last one picked.
    try { this.open = props()?.open ?? localStorage.getItem("open") ?? null; } catch { this.open = null; }
    this.error = null;
    this.busy = false;
    this.width = 240;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.script = await readTextFile(`${appHome()}/mods/host-stats/probe.sh`);
      this.poll(cx);
    });
    cx.timer.every(EVERY_MS, (cx) => this.poll(cx));
  }

  poll(cx) {
    if (!this.script || this.busy) return;
    const on = machine(), k = on ?? "";
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", this.script], { on, timeout: 15000 });
        const s = this.stats[k] = parse(r.stdout);
        const h = this.history[k] ??= { CPU: [], MEM: [], DISK: [], GPU: [] };
        for (const [label, value] of this.values(s)) {
          h[label].push(value);
          if (h[label].length > HISTORY) h[label].shift();
        }
        this.error = r.code === 0 ? null : r.stderr.trim().split("\n")[0] || null;
      } catch (e) {
        if ((machine() ?? "") === k) this.error = String(e?.message ?? e);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  values(s) {
    return [
      ["CPU", s.cpu ?? null, s.cores ? (s.pcores && s.ecores ? `${s.cores} (${s.pcores}P+${s.ecores}E)` : `${s.cores} cores`) : null],
      ["MEM", pct(s.memused, s.memtotal), s.memtotal ? `${gb(s.memused)}/${gb(s.memtotal)} GB` : null],
      ["DISK", pct(s.diskused, s.disktotal), s.disktotal ? `${tb(s.disktotal - s.diskused)} free` : null],
      ["GPU", s.gpu ?? null, s.gpuname ? [shortGpu(s.gpuname), s.gpucores && `${s.gpucores}c`].filter(Boolean).join(" · ")
        : s.gpumemtotal ? `${gb(s.gpumemused)}/${gb(s.gpumemtotal)} GB` : null],
    ];
  }

  color(v, t) {
    return v >= 90 ? t.ansi1 : v >= 70 ? t.ansi3 : t.accent;
  }

  // One metric open at a time; the block grows by CHART_PX while a chart shows.
  toggle(label, cx) {
    this.open = this.open === label ? null : label;
    try { this.open ? localStorage.setItem("open", this.open) : localStorage.removeItem("open"); } catch {}
    run("layout.resize", { id: props()?.block ?? "host", px: BASE_PX + (this.open ? CHART_PX : 0) });
    cx.notify();
  }

  // Sparkline: one bar per sample, oldest left, padded on the left until the history fills.
  chart(samples, t) {
    const H = 30, known = samples.filter((v) => v != null);
    const bars = [...Array(Math.max(0, HISTORY - samples.length)).fill(undefined), ...samples];
    const min = known.length ? Math.min(...known) : null, max = known.length ? Math.max(...known) : null;
    const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
    const f = (v) => (v == null ? "—" : `${Math.round(v)}%`);
    return v_flex().px(16).pb(6).gap(3).flex_none()
      .child(h_flex().h(H).gap(1).items_end().rounded(3).bg(t.raised).px(2).pt(2)
        .children(bars.map((v) => div().flex_1().min_w(0)
          .h(v == null ? 0 : Math.max(1, Math.round((Math.max(0, Math.min(100, v)) / 100) * (H - 2))))
          .rounded_t(1).bg(v == null ? t.raised : this.color(v, t)))))
      .child(h_flex().justify_between().text_size(10).text_color(t.dim)
        .child(`${Math.round((samples.length * EVERY_MS) / 60000 * 10) / 10} min`)
        .child(`min ${f(min)} · avg ${f(avg)} · max ${f(max)}`));
  }

  bar(value, t) {
    const v = value == null ? 0 : Math.max(0, Math.min(100, value));
    const color = this.color(v, t);
    return div().flex_1().min_w(0).h(4).rounded(2).bg(t.raised).overflow_hidden()
      .child(div().h_full().rounded(2).bg(color).w(Math.round(v * 10) / 10 + "%"));
  }

  row(label, value, detail, t, compact) {
    const text = value == null ? "—" : `${Math.round(value)}%`;
    if (compact) {
      return v_flex().items_center().gap(1)
        .child(div().text_size(9).text_color(t.dim).child(label))
        .child(div().text_size(11).text_color(value == null ? t.dim : t.foreground).child(text));
    }
    const open = this.open === label;
    return h_flex().id(`host-${label}`).h(24).px(16).gap(8).items_center().text_size(11).cursor_pointer()
      .when(open, (el) => el.bg(t.selected)).hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => this.toggle(label, cx))
      .child(div().w(34).flex_none().text_color(open ? t.foreground : t.dim).child(label))
      .child(this.bar(value, t))
      .child(div().w(32).flex_none().text_right().text_color(value == null ? t.dim : t.foreground).child(text))
      .child(div().w(84).flex_none().text_right().truncate().text_color(t.dim).child(detail ?? ""));
  }

  render() {
    const t = theme(), on = machine(), s = this.stats[on ?? ""] ?? {};
    const compact = this.width < 160;
    const rows = this.values(s), history = this.history[on ?? ""] ?? {};
    const name = on ?? s.host ?? "This computer";
    return v_flex().id("host-stats").size_full().overflow_hidden()
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .when(!compact, (el) => el.child(h_flex().px(16).h(41).pt(14).pb(5).flex_none().items_center().justify_between()
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Host"))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(name))))
      .when(compact, (el) => el.pt(8).gap(6).items_center())
      .children(rows.flatMap(([label, value, detail]) => {
        const row = this.row(label, value, detail, t, compact);
        return this.open === label && !compact ? [row, this.chart(history[label] ?? [], t)] : [row];
      }))
      .when(Boolean(this.error) && !compact, (el) => el.child(div().px(16).pt(2).truncate().text_size(10).text_color(t.ansi1).child(this.error)));
  }
}
