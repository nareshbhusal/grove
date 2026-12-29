// The tree switcher, minus the drawing: which rows it shows, and what each key does. Pure, so it can be tested.
//
//   view  what there is: { nodes, panels, panelId, folderId, activeId, pinned: [nodeId], digits: Map(nodeId -> "1".."9") }
//         (panelId / folderId: where the window is; digits: what Alt+number would go to)
//   ui    what you have done in the menu: { panelId, rootId, folds, cursor, at, query, filtering, pending }
//
//   rowsOf(view, ui)          -> [{ id, node, depth, hasKids, folded, where, section }]
//   press(view, ui, key, mods) -> { ui, effect, used }
//         effect: null | { type: "open", id } | { type: "enter", id } (a folder) | { type: "kill", id } | { type: "close" }
//                 | { type: "hints" } (show or hide the key hints)
//         used:   false when the key is not the switcher's (typing in the filter)
//
// Nothing here changes the tree or switches tabs: folding and walking about stay inside the menu.

import { childrenOf } from "./tree.js";
import { parseQuery, matches } from "./search.js";

const PAGE = 10;

const shows = (n) => n.type !== "note" && !n.pinned;

export const isFolded = (view, ui, id) => ui.folds.get(id) ?? !!view.nodes[id]?.collapsed;

const panelName = (view, id) => view.panels.find((p) => p.id === id)?.name ?? "";

// Ids above `id`, nearest first.
function above(nodes, id) {
  const out = [];
  for (let p = nodes[id]?.parentId; p && nodes[p]; p = nodes[p].parentId) out.push(p);
  return out;
}

export function open(view) {
  const folds = new Map();
  for (const a of above(view.nodes, view.activeId)) folds.set(a, false); // the tab you are on is in sight
  const ui = { panelId: view.panelId, rootId: view.folderId ?? null, folds, cursor: view.activeId ?? null, at: 0, query: "", filtering: false, pending: "" };
  return settle(view, ui);
}

function walk(view, ui, panelId, parentId, depth, out) {
  for (const n of childrenOf(view.nodes, parentId, panelId)) {
    if (n.type === "note") continue;
    if (n.pinned) { walk(view, ui, n.panelId, n.id, depth, out); continue; } // listed above; its children stay here
    const hasKids = childrenOf(view.nodes, n.id, n.panelId).some(shows);
    const folded = hasKids && isFolded(view, ui, n.id);
    out.push({ id: n.id, node: n, depth, hasKids, folded, where: "", section: "tree" });
    if (!folded) walk(view, ui, n.panelId, n.id, depth + 1, out);
  }
}

// Every match in every panel, the panel you are looking at first; folds do not hide matches.
function search(view, ui, terms) {
  const out = [];
  const order = [ui.panelId, ...view.panels.map((p) => p.id).filter((id) => id !== ui.panelId)];
  for (const panelId of order) {
    const visit = (parentId, folders) => {
      for (const n of childrenOf(view.nodes, parentId, panelId)) {
        if (n.type !== "note" && matches(n, terms)) {
          const where = [panelId === ui.panelId ? "" : panelName(view, panelId), ...folders].filter(Boolean).join(" › ");
          out.push({ id: n.id, node: n, depth: 0, hasKids: false, folded: false, where, section: "found" });
        }
        visit(n.id, n.type === "folder" ? [...folders, n.name || "Folder"] : folders);
      }
    };
    visit(null, []);
  }
  return out;
}

export function rowsOf(view, ui) {
  const terms = parseQuery(ui.query);
  if (terms.length) return search(view, ui, terms);
  const out = view.pinned
    .map((id) => view.nodes[id])
    .filter(Boolean)
    .map((node) => ({ id: node.id, node, depth: 0, hasKids: false, folded: false, where: "", section: "pinned" }));
  walk(view, ui, ui.panelId, ui.rootId, 0, out);
  return out;
}

// Keep the highlight on a row that is there: the same one, else whatever now stands where it stood.
export function settle(view, ui) {
  // the panel or the folder looked at may have been deleted while the menu was open
  if (!view.panels.some((p) => p.id === ui.panelId)) ui = { ...ui, panelId: view.panelId, rootId: view.folderId ?? null };
  if (ui.rootId && !view.nodes[ui.rootId]) ui = { ...ui, rootId: null };
  const rows = rowsOf(view, ui);
  if (!rows.length) return { ...ui, cursor: null, at: 0 };
  let at = rows.findIndex((r) => r.id === ui.cursor);
  if (at < 0) {
    // nothing chosen yet: the first row of the tree rather than a pinned tab
    at = ui.cursor == null ? Math.max(0, rows.findIndex((r) => r.section !== "pinned")) : Math.min(ui.at, rows.length - 1);
  }
  return { ...ui, cursor: rows[at].id, at };
}

function toPanel(view, ui, panelId) {
  const home = panelId === view.panelId;
  const next = { ...ui, panelId, rootId: home ? view.folderId ?? null : null, cursor: home ? view.activeId : null, at: 0, query: "", filtering: false, pending: "" };
  return settle(view, next);
}

export function showPanel(view, ui, panelId) {
  return view.panels.some((p) => p.id === panelId) ? toPanel(view, ui, panelId) : ui;
}

export function toggle(view, ui, id) {
  const folds = new Map(ui.folds).set(id, !isFolded(view, ui, id));
  return settle(view, { ...ui, folds });
}

// Fold or unfold a branch with everything under it, all levels at once.
function toggleAll(view, ui, row) {
  const fold = !row.folded;
  const folds = new Map(ui.folds);
  const visit = (node) => {
    const kids = childrenOf(view.nodes, node.id, node.panelId).filter(shows);
    if (kids.length) folds.set(node.id, fold);
    kids.forEach(visit);
  };
  visit(row.node);
  return settle(view, { ...ui, folds });
}

// What choosing a row does.
export function choose(row) {
  return row ? { type: row.node.type === "folder" ? "enter" : "open", id: row.id } : null;
}

export function press(view, ui, key, { ctrl = false, shift = false, alt = false, meta = false } = {}) {
  const no = { ui, effect: null, used: false };
  if (alt || meta) return no;
  const rows = rowsOf(view, ui);
  const at = rows.findIndex((r) => r.id === ui.cursor);
  const row = rows[at] ?? null;
  const done = (next = ui, effect = null) => ({ ui: { ...next, pending: next.pending === ui.pending ? "" : next.pending }, effect, used: true });
  const go = (i) => done(rows.length ? { ...ui, cursor: rows[i].id, at: i } : ui);
  const by = (d, wrap) => go(wrap ? (at + d + rows.length) % (rows.length || 1) : Math.max(0, Math.min(rows.length - 1, at + d)));
  const out = () => done(settle(view, { ...ui, filtering: false, query: "" }));

  // Keys that work whether or not you are typing a filter.
  const ctrlMove = ctrl && { j: 1, n: 1, k: -1, p: -1 }[key];
  if (ctrlMove) return by(ctrlMove, true);
  if (ctrl) return no;
  if (key === "ArrowDown") return by(1, true);
  if (key === "ArrowUp") return by(-1, true);
  if (key === "PageDown") return by(PAGE, false);
  if (key === "PageUp") return by(-PAGE, false);
  if (key === "Enter") return done(ui, choose(row));
  // Tab folds or unfolds what is under the highlighted row; with Shift, every level of it. It is always taken, so
  // that it never moves the keyboard out of the menu.
  if (key === "Tab") {
    if (!row?.hasKids) return done();
    return done(shift ? toggleAll(view, ui, row) : toggle(view, ui, row.id));
  }

  if (ui.filtering) {
    if (key === "Escape") return out();
    if (key === "Backspace" && !ui.query) return out();
    return no; // typed into the box
  }

  // gg: the top. gt / gs (or gT): the next / previous panel's tree, the keys that step through tabs elsewhere.
  if (ui.pending === "g") {
    if (key === "Shift") return no; // on the way to gT
    if (key === "g") return go(0);
    if (key === "t") return done(toPanel(view, ui, neighbour(view, ui, 1)));
    if (key === "s" || key === "T") return done(toPanel(view, ui, neighbour(view, ui, -1)));
    ui = { ...ui, pending: "" }; // anything else is its own key
  }
  if (key === "g") return { ui: { ...ui, pending: "g" }, effect: null, used: true };

  // Back out of the folder being looked at, onto its row.
  const widen = () => {
    const from = view.nodes[ui.rootId];
    if (!from) return done();
    const parent = from.parentId ? view.nodes[from.parentId] : null;
    const rootId = parent?.type === "folder" ? parent.id : null;
    const folds = new Map(ui.folds);
    for (const a of above(view.nodes, from.id)) folds.set(a, false);
    return done(settle(view, { ...ui, rootId, folds, cursor: from.id }));
  };

  // The next or previous folder or row with something under it; else the end of the list.
  const jump = (d) => {
    for (let i = at + d; i >= 0 && i < rows.length; i += d) if (rows[i].hasKids || rows[i].node.type === "folder") return go(i);
    return go(d > 0 ? Math.max(0, rows.length - 1) : 0);
  };

  switch (key) {
    case "j": return by(1, true);
    case "k": return by(-1, true);
    case "d": return by(PAGE, false);
    case "u": return by(-PAGE, false);
    case "Home": return go(0);
    case "End":
    case "G": return go(Math.max(0, rows.length - 1));
    case "l":
    case "ArrowRight": {
      if (!row?.hasKids) return done();
      if (row.folded) return done(toggle(view, ui, row.id));
      return by(1, false);
    }
    case "h":
    case "ArrowLeft": {
      if (row?.hasKids && !row.folded) return done(toggle(view, ui, row.id));
      const parent = row ? rows.findIndex((r) => r.id === row.node.parentId) : -1;
      return parent >= 0 ? go(parent) : widen();
    }
    case "Backspace": return widen();
    case " ":
    case "o": return done(ui, choose(row));
    case "{": return jump(-1);
    case "}": return jump(1);
    case "?": return done(ui, { type: "hints" });
    case "x":
    case "Delete": return done(ui, row && row.node.type === "tab" ? { type: "kill", id: row.id } : null);
    case "/": return done({ ...ui, filtering: true, query: "" });
    case "[": return done(toPanel(view, ui, neighbour(view, ui, -1)));
    case "]": return done(toPanel(view, ui, neighbour(view, ui, 1)));
    case "q":
    case "Escape": return done(ui, { type: "close" });
    default: {
      if (!/^[1-9]$/.test(key)) return no;
      const hit = [...view.digits].find(([, d]) => d === key);
      return done(ui, hit ? { type: "open", id: hit[0] } : null);
    }
  }
}

function neighbour(view, ui, d) {
  const ids = view.panels.map((p) => p.id);
  return ids[(ids.indexOf(ui.panelId) + d + ids.length) % ids.length];
}

// The walk keys (Alt+Up / Down) in the menu: from tab to tab, past folders (and, if asked, past what is not loaded).
export function step(view, ui, dir, skipUnloaded = false) {
  const rows = rowsOf(view, ui);
  const at = rows.findIndex((r) => r.id === ui.cursor);
  for (let k = 1; k <= rows.length; k++) {
    const i = (((at + dir * k) % rows.length) + rows.length) % rows.length;
    const node = rows[i].node;
    if (node.type !== "tab" || (skipUnloaded && (node.tabId == null || node.discarded))) continue;
    return { ...ui, cursor: rows[i].id, at: i, pending: "" };
  }
  return ui;
}

// Which tab each of Firefox's Alt+number keys reaches, from the window's tabs as tabs.query gives them:
// the first eight that are not hidden, and 9 for the last.
export function digitsFor(tabs, nodeIdOfTab) {
  const strip = tabs.filter((t) => !t.hidden).sort((a, b) => a.index - b.index);
  const out = new Map();
  strip.slice(0, 8).forEach((t, i) => {
    const id = nodeIdOfTab(t.id);
    if (id) out.set(id, String(i + 1));
  });
  if (strip.length > 8) {
    const id = nodeIdOfTab(strip.at(-1).id);
    if (id) out.set(id, "9");
  }
  return out;
}
