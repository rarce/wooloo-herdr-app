// Agent quota: remaining Claude Code and Codex plan limits, from the same OAuth endpoints
// CodexBar uses (github.com/steipete/CodexBar, docs/claude.md and docs/codex.md):
//   Claude: GET https://api.anthropic.com/api/oauth/usage, token from the macOS Keychain item
//           "Claude Code-credentials" (claudeAiOauth.accessToken) or ~/.claude/.credentials.json.
//   Codex:  GET https://chatgpt.com/backend-api/wham/usage, token + account from ~/.codex/auth.json.
// Tokens are read on each refresh and used only for that request: never kept on `this`, written
// or logged. Expired tokens are not refreshed here (that would rotate the CLI's refresh token);
// using the CLI renews them. Always this computer: quotas belong to the account, not the space.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, home, theme, props, run, checking } from "herdr";

const EVERY_MS = 5 * 60 * 1000; // the endpoints rate-limit; CodexBar's floor is 60 s
const TICK_MS = 60 * 1000; // re-render reset countdowns
const HEADER_PX = 41, PROVIDER_PX = 26, ROW_PX = 24, NOTE_PX = 18, PAD_PX = 8;

function windowLabel(seconds) {
  if (!seconds) return "";
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  return `${Math.round(seconds / 3600)}h`;
}

function until(ms) {
  const s = Math.max(0, (ms - Date.now()) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

async function claudeToken() {
  const r = await exec("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"]).catch(() => null);
  let raw = r?.code === 0 ? r.stdout : null;
  if (!raw) raw = await readTextFile(`${home()}/.claude/.credentials.json`).catch(() => null);
  if (!raw) throw new Error("No Claude Code login found");
  const c = JSON.parse(raw).claudeAiOauth;
  if (!c?.accessToken) throw new Error("No Claude Code login found");
  if (c.expiresAt && c.expiresAt < Date.now()) throw new Error("Token expired: use Claude Code to renew it");
  return { token: c.accessToken, plan: c.subscriptionType ?? null };
}

async function claude(version) {
  const { token, plan } = await claudeToken();
  const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      Authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
      Accept: "application/json",
      "User-Agent": `claude-cli/${version} (external, cli)`,
    },
  });
  if (!res.ok) throw new Error(res.status === 401 ? "Not authorized: sign in to Claude Code again" : res.status === 429 ? "Rate limited, retrying later" : `HTTP ${res.status}`);
  const u = await res.json();
  const rows = [];
  const add = (label, w) => {
    if (w && typeof w.utilization === "number") rows.push({ label, used: w.utilization, resets: w.resets_at ? Date.parse(w.resets_at) : null });
  };
  add("5h", u.five_hour);
  add("7d", u.seven_day ?? u.seven_day_oauth_apps);
  add("Opus 7d", u.seven_day_opus);
  add("Sonnet 7d", u.seven_day_sonnet);
  for (const l of u.limits ?? []) {
    const name = l?.scope?.model?.display_name;
    if (l?.kind !== "weekly_scoped" || !name || typeof l.percent !== "number" || rows.some((r) => r.label.startsWith(name))) continue;
    rows.push({ label: `${name} 7d`, used: l.percent, resets: l.resets_at ? Date.parse(l.resets_at) : null });
  }
  return { plan, rows, note: null };
}

async function codex() {
  const raw = await readTextFile(`${home()}/.codex/auth.json`).catch(() => null);
  const t = raw ? JSON.parse(raw).tokens : null;
  if (!t?.access_token) throw new Error("No Codex login found");
  const headers = { Authorization: `Bearer ${t.access_token}`, Accept: "application/json", "User-Agent": "codex-cli" };
  if (t.account_id) headers["ChatGPT-Account-Id"] = t.account_id;
  const res = await fetch("https://chatgpt.com/backend-api/wham/usage", { headers });
  if (!res.ok) throw new Error(res.status === 401 ? "Not authorized: sign in to Codex again" : res.status === 429 ? "Rate limited, retrying later" : `HTTP ${res.status}`);
  const u = await res.json();
  const rows = [];
  const add = (prefix, w) => {
    if (w && typeof w.used_percent === "number")
      rows.push({ label: `${prefix}${windowLabel(w.limit_window_seconds)}`, used: w.used_percent, resets: w.reset_at ? w.reset_at * 1000 : null });
  };
  add("", u.rate_limit?.primary_window);
  add("", u.rate_limit?.secondary_window);
  for (const a of u.additional_rate_limits ?? []) {
    const name = a?.limit_name ?? a?.name;
    if (!name) continue;
    add(`${name} `, a.rate_limit?.primary_window);
    add(`${name} `, a.rate_limit?.secondary_window);
  }
  rows.sort((a, b) => (a.label.length - b.label.length) || a.label.localeCompare(b.label));
  const resets = u.rate_limit_reset_credits?.available_count;
  return { plan: u.plan_type ?? null, rows, note: resets > 0 ? `${resets} reset credit${resets > 1 ? "s" : ""}` : null };
}

export default class AgentQuota extends View {
  init(_props, cx) {
    this.data = { claude: null, codex: null }; // { plan, rows, note } | { error }
    this.loading = false;
    this.updated = null;
    this.width = 240;
    this.height = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const v = await exec("claude", ["--version"]).catch(() => null);
      this.version = v?.code === 0 ? v.stdout.trim().split(/\s+/)[0] : "2.1.0";
      this.refresh(cx);
    });
    cx.timer.every(EVERY_MS, (cx) => this.refresh(cx));
    cx.timer.every(TICK_MS, (cx) => cx.notify());
  }

  refresh(cx) {
    if (this.loading || !this.version) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const [c, x] = await Promise.allSettled([claude(this.version), codex()]);
      // A failed refresh keeps the last good numbers and shows why.
      const merge = (prev, r) => r.status === "fulfilled" ? r.value : { ...(prev?.rows ? prev : {}), error: String(r.reason?.message ?? r.reason) };
      this.data = { claude: merge(this.data.claude, c), codex: merge(this.data.codex, x) };
      this.updated = Date.now();
      this.loading = false;
      this.fit();
      cx.notify();
    });
  }

  // Grow or shrink the sidebar block to fit the rows (its id comes from props.block).
  fit() {
    let px = HEADER_PX + PAD_PX;
    for (const d of Object.values(this.data)) px += PROVIDER_PX + (d?.rows?.length ?? 0) * ROW_PX + (d?.error ? NOTE_PX : 0);
    if (px !== this.height) {
      this.height = px;
      run("layout.resize", { id: props()?.block ?? "quota", px });
    }
  }

  provider(name, icon, d, t, compact) {
    const head = h_flex().h(PROVIDER_PX).px(compact ? 0 : 16).gap(6).items_center().when(compact, (el) => el.justify_center())
      .child(image(icon).size(14).flex_none())
      .when(!compact, (el) => el
        .child(div().text_size(11.5).text_color(t.foreground).child(name))
        .when(Boolean(d?.plan), (el) => el.child(div().text_size(10).text_color(t.dim).child(d.plan)))
        .child(div().flex_1())
        .when(Boolean(d?.note), (el) => el.child(div().text_size(10).text_color(t.dim).child(d.note))));
    const rows = (d?.rows ?? []).map((r) => this.row(r, t, compact));
    const error = d?.error && !compact
      ? [div().h(NOTE_PX).px(16).truncate().text_size(10).text_color(t.ansi1).child(d.error)] : [];
    return v_flex().child(head).children(rows).children(error);
  }

  row(r, t, compact) {
    const left = Math.max(0, Math.min(100, 100 - r.used));
    const color = left <= 10 ? t.ansi1 : left <= 30 ? t.ansi3 : t.accent;
    if (compact) return div().h(ROW_PX).text_size(11).text_center().text_color(color).child(`${Math.round(left)}%`);
    return h_flex().h(ROW_PX).px(16).gap(8).items_center().text_size(11)
      .child(div().w(56).flex_none().text_color(t.dim).truncate().child(r.label))
      .child(div().flex_1().min_w(0).h(4).rounded(2).bg(t.raised).overflow_hidden()
        .child(div().h_full().rounded(2).bg(color).w(`${left}%`)))
      .child(div().w(54).flex_none().text_right().text_color(t.foreground).child(`${Math.round(left)}% left`))
      .child(div().w(62).flex_none().text_right().truncate().text_color(t.dim).child(r.resets ? `↺ ${until(r.resets)}` : ""));
  }

  render() {
    const t = theme(), compact = this.width < 160;
    return v_flex().id("agent-quota").size_full().overflow_hidden()
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .when(!compact, (el) => el.child(h_flex().px(16).h(HEADER_PX).pt(14).pb(5).flex_none().items_center().justify_between()
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Quota"))
        .child(div().id("quota-refresh").px(4).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx))
          .child(this.loading ? div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)
            : this.updated ? `${ago(this.updated)} ↻` : "↻"))))
      .when(compact, (el) => el.pt(8))
      .child(this.provider("Claude Code", "icons/claude.svg", this.data.claude, t, compact))
      .child(this.provider("Codex", "icons/codex.svg", this.data.codex, t, compact));
  }
}
