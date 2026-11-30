// Editor: a tab per space with one file tab per open file. Files opens files here (open.js).
//
//   ⌘S save · ⌥Z word wrap · ⇧⌘V Markdown preview (keys.json "mod:editor")
//
// Saving never clobbers an agent's edit: writeTextFile only writes while the file still
// holds what was loaded; otherwise the bar offers Reload (take theirs) or Overwrite (keep
// yours). A file with no unsaved edits follows outside changes by itself.
// Read-only: files on another machine (writeTextFile is local only) and files of 1 MiB or
// more (readTextFile stops there, so saving would cut them).
// Props: { space, file?, root?, machine? }. Open files are remembered per space in shared
// "editor.session"; word wrap in "editor.prefs"; "editor.where" tells the side panels
// (files-editor, changes-editor, github) which folder to show while this tab is focused.
// Design after github.com/ReidenXerx/herdr-editor (Apache-2.0), reimplemented here: no
// formatter, external editor or go-to-line, and nothing is run with exec.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { props, theme, settings, readTextFile, writeTextFile, home, notify, shared, setShared, spaces, run, nextCommand, checking } from "herdr";
import { OPEN_KEY, editorPane } from "./open.js";

const MAX_BYTES = 1024 * 1024;
const SESSION_KEY = "editor.session";
const PREFS_KEY = "editor.prefs";
const WHERE_KEY = "editor.where";
const TICK_MS = 2000;   // how often the shown file is compared with the disk
const REMOTE_EVERY = 3; // ... every 3rd tick for a file on another machine

const base = (p) => p.split("/").pop();
const isMarkdown = (p) => /\.(md|mdx|markdown)$/i.test(p);
const prefs = () => shared(PREFS_KEY) ?? {};

// Herdr highlights with syntect's default grammars, found by extension; map the ones it
// lacks to the closest it has (as the shipped Files panel does).
const CLOSEST = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  jsonc: "json", json5: "json", toml: "yaml", svelte: "html", vue: "html", astro: "html",
  scss: "css", less: "css", sass: "css", mdx: "md", zsh: "sh", fish: "sh", kt: "java", kts: "java",
};
function language(file) {
  const name = base(file).toLowerCase();
  if (name === "makefile" || name === "gnumakefile") return "Makefile";
  if (name === "dockerfile") return "sh";
  const ext = name.includes(".") ? name.split(".").pop() : "";
  return ext ? CLOSEST[ext] ?? ext : "text";
}

// UTF-8 size without TextEncoder (not every runtime has it).
function utf8Bytes(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3;
  }
  return n;
}

export default class EditorView extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.space = p.space ?? spaces().find((s) => s.active)?.id ?? null;
    // doc: { file, root, machine, state, original, dirty, readonly, note, error, conflict, gone, loading, preview, wrap }
    this.docs = [];
    this.active = -1;
    this.confirm = null; // index of a dirty doc whose close asks "discard?"
    this.ticks = 0;
    this.handle = cx.focus_handle();
    this.seen = shared(OPEN_KEY)?.nonce ?? null; // an old request isn't a new one
    if (checking()) return;

    const saved = (shared(SESSION_KEY) ?? {})[this.space];
    for (const d of saved?.files ?? []) this.open({ ...d, restored: true }, cx, false);
    if (saved && this.docs.length) this.active = Math.min(saved.active ?? 0, this.docs.length - 1);
    if (p.file) this.open({ file: p.file, root: p.root ?? null, machine: p.machine ?? null }, cx);

    cx.timer.every(TICK_MS, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const doc = this.doc();
        if (c === "focus") doc?.state ? doc.state.focus() : this.handle.focus(); // pane.go gave us the keyboard
        else if (c === "save") this.save(doc, cx);
        else if (c === "revert") this.revert(doc, cx);
        else if (c === "close") this.close(this.active, cx);
        else if (c === "next" || c === "prev") this.select(this.active + (c === "next" ? 1 : -1), cx);
        else if (c === "wrap") this.toggleWrap(cx);
        else if (c === "preview") this.togglePreview(doc, cx);
        cx.notify();
      }
    });
  }

  doc() { return this.docs[this.active] ?? null; }

  persist() {
    const all = { ...(shared(SESSION_KEY) ?? {}) };
    if (this.docs.length) all[this.space] = { files: this.docs.map(({ file, root, machine }) => ({ file, root, machine })), active: this.active };
    else delete all[this.space];
    setShared(SESSION_KEY, all);
    // Where the side panels (Files, Changes, GitHub) look while this tab is focused: a mod
    // pane has no cwd, so they'd fall back to the space folder.
    const doc = this.doc();
    const cwd = doc ? doc.root ?? doc.file.slice(0, doc.file.lastIndexOf("/")) : null;
    const where = { ...(shared(WHERE_KEY) ?? {}) }, prev = where[this.space];
    if (prev?.cwd === cwd && (prev?.on ?? null) === (doc?.machine ?? null)) return;
    if (cwd) where[this.space] = { cwd, on: doc.machine ?? null };
    else delete where[this.space];
    setShared(WHERE_KEY, where);
  }

  open(spec, cx, activate = true) {
    const machine = spec.machine ?? null;
    let i = this.docs.findIndex((d) => d.file === spec.file && d.machine === machine);
    if (i < 0) {
      const doc = { file: spec.file, root: spec.root ?? null, machine, state: null, original: null, dirty: false, readonly: false,
        note: null, error: null, conflict: false, gone: false, loading: true, preview: false, wrap: false, restored: Boolean(spec.restored) };
      this.docs.push(doc);
      i = this.docs.length - 1;
      this.load(doc, cx);
    }
    if (activate || this.active < 0) this.active = i;
    this.confirm = null;
    this.persist();
    this.doc()?.state?.focus();
    cx.notify();
  }

  // Word wrap is fixed when a state is made, so changing it means a new state (rebuild).
  makeState(doc, value) {
    const t = theme();
    doc.wrap = Boolean(prefs().wrap);
    const options = {
      value, readonly: doc.readonly, font_size: 13, soft_wrap: doc.wrap,
      ...(settings()?.font_family ? { font_family: settings().font_family } : {}),
      syntax: {
        keyword: t.ansi5, string: t.ansi2, "string.escape": t.ansi6, comment: t.dim,
        function: t.ansi4, type: t.ansi3, number: t.ansi6, constant: t.ansi6,
        boolean: t.ansi6, variable: t.foreground, operator: t.muted, punctuation: t.muted,
      },
    };
    let state;
    try { state = EditorState.new({ ...options, language: language(doc.file) }); }
    catch { state = EditorState.new({ ...options, language: "text" }); }
    state.on("change", (_e, cx) => {
      const dirty = !doc.readonly && state.value() !== doc.original;
      if (dirty !== doc.dirty) { doc.dirty = dirty; cx.notify(); }
    });
    return state;
  }

  rebuild(doc) {
    if (!doc?.state) return;
    const value = doc.state.value(), sel = doc.state.selected_range();
    doc.state.release();
    doc.state = this.makeState(doc, value);
    try { doc.state.set_selected_range(sel); } catch {}
    doc.state.focus();
  }

  load(doc, cx) {
    cx.spawn(async (cx) => {
      let text = null;
      try { text = await readTextFile(doc.file, { on: doc.machine }); }
      catch (e) { doc.error = `Can't read this file: ${e?.message ?? e}`; }
      if (!doc.error && text === null) {
        // A file remembered from last time that's gone since: drop it quietly.
        if (doc.restored) { const i = this.docs.indexOf(doc); if (i >= 0) this.close(i, cx, true); return; }
        doc.error = "This file doesn't exist.";
      }
      if (!doc.error && text.includes("\u0000")) doc.error = "Binary file: nothing to show.";
      if (doc.error) { doc.loading = false; cx.notify(); return; }
      const big = utf8Bytes(text) >= MAX_BYTES;
      doc.readonly = Boolean(doc.machine) || big;
      doc.note = doc.machine ? `Read-only: on ${doc.machine}` : big ? "Read-only: 1 MB or more, showing the first 1 MB" : null;
      doc.original = text;
      doc.state = this.makeState(doc, text);
      doc.loading = false;
      if (this.doc() === doc) doc.state.focus();
      cx.notify();
    });
  }

  // A clean buffer takes outside changes (an agent's edit) at once; a dirty one is only
  // marked, so the person decides at save time.
  follow(cx) {
    const doc = this.doc();
    if (!doc || doc.loading || doc.error || !doc.state) return;
    if (doc.machine && ++this.ticks % REMOTE_EVERY) return;
    cx.spawn(async (cx) => {
      let text;
      try { text = await readTextFile(doc.file, { on: doc.machine }); } catch { return; }
      if (this.doc() !== doc || !doc.state) return;
      const gone = text === null;
      if (gone !== doc.gone) { doc.gone = gone; cx.notify(); }
      if (gone || text === doc.original) return;
      if (doc.dirty) { if (!doc.conflict) { doc.conflict = true; cx.notify(); } return; }
      doc.original = text; // first, so the change event doesn't mark it dirty
      doc.state.set_value(text);
      cx.notify();
    });
  }

  save(doc, cx, overwrite = false) {
    if (!doc?.state || doc.readonly || (!doc.dirty && !overwrite)) return;
    const text = doc.state.value();
    cx.spawn(async (cx) => {
      let expected = doc.original;
      if (overwrite) { try { expected = await readTextFile(doc.file); } catch {} }
      try {
        // A file deleted since it was opened is created again (expected null).
        await writeTextFile(doc.file, text, doc.gone && overwrite ? null : expected);
        doc.original = text;
        doc.dirty = doc.state.value() !== text;
        doc.conflict = false;
        doc.gone = false;
      } catch (e) {
        let disk = null;
        try { disk = await readTextFile(doc.file); } catch {}
        if (disk !== doc.original) {
          doc.conflict = true;
          notify({ title: "Not saved", body: `${base(doc.file)} changed on disk since it was opened. Reload takes the new version; Overwrite keeps yours.`, level: "warning" });
        } else {
          notify({ title: "Not saved", body: `${base(doc.file)}: ${e?.message ?? e}`, level: "error" });
        }
      }
      cx.notify();
    });
  }

  revert(doc, cx) {
    if (!doc?.state || !doc.dirty) return;
    doc.state.set_value(doc.original);
    doc.dirty = false;
    cx.notify();
  }

  reload(doc, cx) {
    if (!doc) return;
    doc.state?.release();
    Object.assign(doc, { state: null, original: null, dirty: false, note: null, error: null, conflict: false, gone: false, loading: true });
    this.load(doc, cx);
    cx.notify();
  }

  select(i, cx) {
    if (!this.docs.length) return;
    this.active = (i + this.docs.length) % this.docs.length;
    this.confirm = null;
    const doc = this.doc();
    if (doc?.state && doc.wrap !== Boolean(prefs().wrap)) this.rebuild(doc);
    else doc?.state?.focus();
    this.persist();
    this.follow(cx);
  }

  close(i, cx, discard = false) {
    const doc = this.docs[i];
    if (!doc) return;
    if (doc.dirty && !discard) { this.confirm = i; this.active = i; cx.notify(); return; }
    doc.state?.release();
    this.docs.splice(i, 1);
    this.confirm = null;
    if (this.active >= this.docs.length) this.active = this.docs.length - 1;
    else if (i < this.active) this.active--;
    this.persist();
    if (!this.docs.length) {
      // The last file closed: close this pane (and its tab, if it was alone there).
      const me = editorPane(spaces().find((s) => s.id === this.space));
      if (me) run("pane.close", { pane: me.pane });
    } else this.doc()?.state?.focus();
    cx.notify();
  }

  toggleWrap(cx) {
    setShared(PREFS_KEY, { ...prefs(), wrap: !prefs().wrap });
    this.rebuild(this.doc()); // the others follow when they're shown (select)
    cx.notify();
  }

  togglePreview(doc, cx) {
    if (!doc || !isMarkdown(doc.file)) return;
    doc.preview = !doc.preview;
    if (!doc.preview) doc.state?.focus();
    cx.notify();
  }

  // ── UI ──────────────────────────────────────────────────────────────────────

  button(t, id, label, onClick, tone, on = false) {
    return h_flex().id(id).flex_none().px(7).h(22).items_center().rounded(5).cursor_pointer()
      .text_color(on ? t.foreground : tone ?? t.dim).when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(label);
  }

  tabStrip(t) {
    return h_flex().id("editor-tabs").h(32).flex_none().px(6).gap(2).items_end().bg(t.chrome).border_b(1).border_color(t.border).overflow_x_scroll()
      .children(this.docs.map((d, i) => {
        const on = i === this.active;
        return h_flex().id(`editor-tab-${i}`).h(28).flex_none().pl(10).pr(4).gap(6).items_center().rounded_t(6)
          .text_size(12).cursor_pointer()
          .bg(on ? t.background : t.chrome).text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.border_1().border_b(0).border_color(t.border))
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => this.select(i, cx))
          .when(d.readonly, (el) => el.child(div().text_size(10).text_color(t.dim).child("RO")))
          .child(div().max_w(180).truncate().child(base(d.file)))
          .child(h_flex().id(`editor-tab-x-${i}`).size(18).items_center().justify_center().rounded(4).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); this.close(i, cx); })
            .child(d.dirty ? div().size(8).rounded(4).bg(d.conflict ? t.ansi3 : t.foreground) : "×"));
      }));
  }

  bar(t, doc) {
    const h = home(), i = this.active;
    const rel = doc.root && doc.file.startsWith(doc.root + "/") ? doc.file.slice(doc.root.length + 1)
      : doc.file.startsWith(h + "/") ? "~" + doc.file.slice(h.length) : doc.file;
    const row = h_flex().h(30).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border).text_size(11.5)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(rel));
    if (this.confirm === i) {
      return row.child(div().flex_none().text_color(t.ansi3).child("Unsaved changes."))
        .child(this.button(t, "ed-discard", "Discard", (cx) => this.close(i, cx, true), t.ansi1))
        .child(this.button(t, "ed-keep", "Keep editing", (cx) => { this.confirm = null; doc.state?.focus(); cx.notify(); }))
        .child(this.button(t, "ed-save-close", "Save", (cx) => this.save(doc, cx), t.foreground));
    }
    if (doc.conflict) {
      return row.child(div().flex_none().text_color(t.ansi3).child("Changed on disk"))
        .child(this.button(t, "ed-reload", "Reload", (cx) => this.reload(doc, cx)))
        .child(this.button(t, "ed-overwrite", "Overwrite", (cx) => this.save(doc, cx, true), t.ansi3));
    }
    const ready = Boolean(doc.state);
    return row
      .when(doc.gone, (el) => el.child(div().flex_none().text_color(t.ansi3).child("Deleted on disk")))
      .when(Boolean(doc.note), (el) => el.child(div().flex_none().text_color(t.dim).child(doc.note)))
      .when(ready && isMarkdown(doc.file), (el) => el.child(this.button(t, "ed-preview", "Preview", (cx) => this.togglePreview(doc, cx), null, doc.preview)))
      .when(ready && !doc.preview, (el) => el.child(this.button(t, "ed-wrap", "Wrap", (cx) => this.toggleWrap(cx), null, doc.wrap)))
      .when(doc.dirty, (el) => el
        .child(this.button(t, "ed-revert", "Revert", (cx) => this.revert(doc, cx)))
        .child(this.button(t, "ed-save", "Save", (cx) => this.save(doc, cx, doc.gone), t.foreground)))
      .when(!doc.dirty, (el) => el.child(this.button(t, "ed-reload", "Reload", (cx) => this.reload(doc, cx))));
  }

  body(t, doc) {
    if (doc.error) return div().p(14).text_color(t.dim).child(doc.error);
    if (!doc.state) return div().p(14).text_color(t.dim).child("Loading…");
    if (doc.preview) {
      return div().id(`editor-md-${this.active}`).flex_1().min_h(0).overflow_y_scroll().px(24).py(18).text_size(13.5)
        .child(TextView.markdown(`editor-md-view-${this.active}`, doc.state.value()));
    }
    return div().flex_1().min_h(0).child(Editor.new(doc.state).size_full());
  }

  render(cx) {
    // A request from another mod (open.js) for this space's editor.
    const req = shared(OPEN_KEY);
    if (req && req.nonce !== this.seen && req.space === this.space && req.file) {
      this.seen = req.nonce;
      this.open(req, cx);
    }
    const t = theme(), doc = this.doc();
    return v_flex().id("editor").track_focus(this.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .on_key_down((e, cx) => {
        // ⌘S / Ctrl+S work even without the keys.json entry.
        if ((e.modifiers.platform || e.modifiers.control) && e.key === "s") { this.save(this.doc(), cx); cx.stop_propagation(); }
      })
      .when(this.docs.length > 0, (el) => el.child(this.tabStrip(t)))
      .child(!doc
        ? div().p(14).text_color(t.dim).child("No file open. Click one in Files.")
        : v_flex().flex_1().min_h(0).child(this.bar(t, doc)).child(this.body(t, doc)));
  }
}
