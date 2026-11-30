// GitHub panel: open pull requests and issues of the active space's repo, via `gh`.
// The repo is the focused pane's folder (like the shipped Files/Changes panels); a remote
// space runs gh on its machine. Click a row to open it in the browser.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, focused, exec, theme, window, checking, shared } from "herdr";

const LIMIT = 50;
const REFRESH_MS = 60000;
const PR_FIELDS = "number,title,author,isDraft,reviewDecision,statusCheckRollup,headRefName,updatedAt,url";
const ISSUE_FIELDS = "number,title,author,labels,updatedAt,url";

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  // In the Editor tab (a mod pane, no cwd), follow the open file's folder (mods/editor).
  const ed = pane?.mod === "editor" ? shared("editor.where")?.[space?.id] : null;
  if (ed?.cwd) return { cwd: ed.cwd, on: ed.on ?? null };
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());

// One status for a PR's checks: failure > pending > success; null when it has none.
function checks(rollup) {
  if (!rollup?.length) return null;
  let pending = false;
  for (const c of rollup) {
    const result = c.conclusion || c.state; // CheckRun: status/conclusion; StatusContext: state
    if (["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(result)) return "failure";
    if ((c.status && c.status !== "COMPLETED") || result === "PENDING" || result === "EXPECTED") pending = true;
  }
  return pending ? "pending" : "success";
}

function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / (86400 * 30))}mo`;
}

const login = (a) => (a?.login ?? "").replace(/^app\//, "");

export default class GitHub extends View {
  init(_props, cx) {
    this.tab = localStorage.getItem("tab") === "issues" ? "issues" : "prs";
    this.context = null;
    this.repo = null; // { nameWithOwner, url }
    this.prs = []; this.issues = [];
    this.error = null; this.loading = false;
    if (checking()) return;
    cx.timer.every(REFRESH_MS, (cx) => this.refresh(cx, true));
  }

  gh(args, loc) {
    return exec("gh", args, { cwd: loc.cwd, on: loc.on, timeout: 20000 });
  }

  // `quiet`: a timer refresh keeps what's shown while it loads.
  refresh(cx, quiet = false) {
    if (checking()) return;
    const loc = location(), context = key();
    if (context !== this.context) {
      this.context = context; this.repo = null; this.prs = []; this.issues = []; this.error = null; quiet = false;
    }
    if (!loc.cwd || this.loading) return;
    cx.spawn(async (cx) => {
      this.loading = true;
      try {
        const repo = await this.gh(["repo", "view", "--json", "nameWithOwner,url"], loc);
        if (key() !== context) return;
        if (repo.code !== 0) throw new Error(repo.stderr.trim().split("\n")[0] || "Not a GitHub repo");
        this.repo = JSON.parse(repo.stdout);
        const [prs, issues] = await Promise.all([
          this.gh(["pr", "list", "--state", "open", "--limit", String(LIMIT), "--json", PR_FIELDS], loc),
          this.gh(["issue", "list", "--state", "open", "--limit", String(LIMIT), "--json", ISSUE_FIELDS], loc),
        ]);
        if (key() !== context) return;
        if (prs.code !== 0) throw new Error(prs.stderr.trim().split("\n")[0] || "gh pr list failed");
        this.prs = JSON.parse(prs.stdout);
        // Repos with issues disabled: show PRs, say so on the Issues tab.
        this.issues = issues.code === 0 ? JSON.parse(issues.stdout) : [];
        this.issuesError = issues.code === 0 ? null : (issues.stderr.trim().split("\n")[0] || "gh issue list failed");
        this.error = null;
      } catch (e) {
        if (key() === context) { this.error = String(e?.message ?? e); this.prs = []; this.issues = []; }
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  open(url) {
    const platform = window()?.platform;
    const [cmd, args] = platform === "windows" ? ["cmd", ["/c", "start", "", url]] : [platform === "linux" ? "xdg-open" : "open", [url]];
    exec(cmd, args).catch(() => {});
  }

  setTab(tab, cx) {
    this.tab = tab;
    localStorage.setItem("tab", tab);
    cx.notify();
  }

  tabButton(id, label, count, t) {
    const on = this.tab === id;
    return h_flex().id(`gh-tab-${id}`).h(24).px(8).gap(5).items_center().rounded(6).cursor_pointer()
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).text_size(12)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.setTab(id, cx))
      .child(label)
      .child(div().text_size(10).text_color(t.dim).child(String(count)));
  }

  badge(text, color, t) {
    return div().flex_none().px(5).rounded(4).border_1().border_color(color).text_size(10).text_color(color).child(text);
  }

  prRow(pr, t) {
    const ci = checks(pr.statusCheckRollup);
    const ciColor = ci === "failure" ? t.ansi1 : ci === "pending" ? t.ansi3 : t.ansi2;
    const review = pr.reviewDecision === "APPROVED" ? ["approved", t.ansi2]
      : pr.reviewDecision === "CHANGES_REQUESTED" ? ["changes", t.ansi1]
      : pr.reviewDecision === "REVIEW_REQUIRED" ? ["review", t.muted] : null;
    return v_flex().id(`pr-${pr.number}`).flex_none().px(8).py(6).gap(2).rounded(7).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.open(pr.url))
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(pr.isDraft ? t.muted : t.foreground).child(pr.title))
        .when(Boolean(ci), (el) => el.child(div().flex_none().size(8).rounded(4).bg(ciColor))))
      .child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
        .when(pr.isDraft, (el) => el.child(this.badge("draft", t.muted, t)))
        .when(Boolean(review), (el) => el.child(this.badge(review[0], review[1], t)))
        .child(div().flex_1().min_w(0).truncate().child(`${pr.headRefName} · ${login(pr.author)}`))
        .child(div().flex_none().child(ago(pr.updatedAt))));
  }

  issueRow(issue, t) {
    const labels = (issue.labels ?? []).slice(0, 3);
    return v_flex().id(`issue-${issue.number}`).flex_none().px(8).py(6).gap(2).rounded(7).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.open(issue.url))
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${issue.number}`))
        .child(div().flex_1().min_w(0).truncate().child(issue.title)))
      .child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
        .children(labels.map((l) => this.badge(l.name, `#${l.color}`, t)))
        .child(div().flex_1().min_w(0).truncate().child(login(issue.author)))
        .child(div().flex_none().child(ago(issue.updatedAt))));
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme();
    const items = this.tab === "prs" ? this.prs : this.issues;
    const empty = this.error
      || (this.tab === "issues" && this.issuesError)
      || (this.loading && !this.repo ? "Loading…" : !location().cwd ? "No folder" : this.tab === "prs" ? "No open pull requests" : "No open issues");
    return v_flex().id("github").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("GitHub"))
        .child(div().id("gh-repo").flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          .when(Boolean(this.repo), (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => this.open(this.repo.url)))
          .child(this.repo?.nameWithOwner ?? ""))
        .child(div().id("gh-refresh").flex_none().px(6).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx))
          .child(this.loading ? div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90) : "↻")))
      .child(h_flex().h(36).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
        .child(this.tabButton("prs", "Pull requests", this.prs.length, t))
        .child(this.tabButton("issues", "Issues", this.issues.length, t)))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("gh-list").absolute().inset_0().overflow_y_scroll().p(6).gap(1)
          .children(items.map((it) => this.tab === "prs" ? this.prRow(it, t) : this.issueRow(it, t)))
          .when(!items.length, (el) => el.child(div().p(8).text_size(12).text_color(this.error ? t.ansi1 : t.dim).child(empty))))
        .child(Scrollbar.vertical("gh-list").absolute().inset_0()));
  }
}
