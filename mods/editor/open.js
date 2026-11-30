// Opens a file in the active space's Editor tab: the editor's whole public interface.
// A mod can't import another mod's code, so a mod that opens files carries a copy of this
// file (files-editor does). Keep the copies identical: scripts/link.sh doesn't sync them.
//
// One Editor tab per space. If the space has one, the request goes through shared state
// "editor.open" = { space, file, root, machine, nonce } and that tab is selected; else
// tab.new makes it with props { space, file, root, machine }.
//   file: absolute path. root: the folder tabs show paths relative to (the repo), or null.
//   machine: the space's machine (null: this computer).
// Design after github.com/ReidenXerx/herdr-editor (Apache-2.0), reimplemented here.

import { spaces, panes, run, setShared } from "herdr";

export const OPEN_KEY = "editor.open";
export const EDITOR_MOD = "editor";

/** The Editor pane of a space ({pane, tab}), or null. */
export function editorPane(space) {
  const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  return panes().find((p) => p.mod === EDITOR_MOD && tabs.has(p.tab)) ?? null;
}

export function openInEditor({ file, root = null, machine = null }) {
  const space = spaces().find((s) => s.active);
  if (!space) return;
  const existing = editorPane(space);
  if (existing) {
    setShared(OPEN_KEY, { space: space.id, file, root, machine, nonce: `${Date.now()}:${Math.random()}` });
    run("tab.select", { id: existing.tab });
    run("pane.focus", { pane: existing.pane });
    return;
  }
  run("tab.new", { name: "Editor", space: space.id, mod: EDITOR_MOD, props: { space: space.id, file, root, machine }, focus: true });
}
