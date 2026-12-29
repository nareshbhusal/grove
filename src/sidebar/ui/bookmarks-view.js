// The bookmark viewer and manager: Firefox's own bookmarks, in the sidebar, in place of the tab list while
// it is open. There is no copy: every change here is a change to the real bookmarks, and changes made
// elsewhere (Firefox's own library, sync, another tool) show up here as they happen.
//
//   click          open it (switches to the tab if it is already open)
//   Ctrl/Cmd-click select or unselect it     Shift-click select a range     (as with tabs; Esc or a click on nothing clears)
//   middle-click   open it behind the current tab     Ctrl+Enter behind, Shift+Enter as a child of the current tab
//   right-click    open, rename, change the address, delete; a folder opens as "saved" tabs (not loaded);
//                  on a selection: open them all, move them, copy their addresses, delete them
//   drag           reorder, move into a folder (the whole selection together); a link dragged in from a page is added where you drop it
//   Up/Down/Left/Right move around (Shift extends the selection), Space selects, Ctrl+A all, Enter opens, F2 renames,
//   Delete deletes (and offers to undo), / searches, Esc clears the selection, then leaves
//
// The same view also serves as a panel's own bookmarks (`embedded`): one real folder, shown above the tabs, with a header
// that folds it away. It has no search or folder tabs; a click opens the page in THIS panel (switching to a tab of this
// panel that already shows it), and a tab dragged onto it is bookmarked there.

import { h, run, cmd, toast } from "./client.js";
import { icon, twistyIcon } from "./icons.js";
import { askText, askConfirm } from "./dialog.js";
import { pickBookmarkFolder } from "./bookmark-picker.js";
import { favicon } from "./tree-view.js";
import { filterTree, hostOf, siteOf, samePage } from "../../lib/bookmarks.js";
import { highlight } from "../../lib/search.js";
import { isExternal, readLinks } from "./external-drop.js";

// Firefox's built-in folders. Menu and Mobile are rarely used: they come last, and only while they hold something.
const SCOPES = [
  ["toolbar_____", "Toolbar"],
  ["unfiled_____", "Other"],
  ["mobile______", "Mobile"],
  ["menu________", "Menu"],
];
const OPTIONAL = new Set(["mobile______", "menu________"]);

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { return {}; } };
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private window or blocked storage: it just is not remembered */ } };

export function createBookmarksView({ root, getState, getWindowId, showMenu, onToggle = () => {}, embedded = false, getDraggingIds = () => [], onFold = () => {} }) {
  const KEY = embedded ? "grove:panel-bookmarks" : "grove:bookmarks-view";
  let open = false;
  let data = null; // { roots }
  let loading = false;
  const saved = read();
  let scope = embedded ? null : SCOPES.some(([id]) => id === saved.scope) ? saved.scope : "toolbar_____";
  const expanded = new Set(saved.expanded ?? []);
  const folded = new Set(saved.folded ?? []); // embedded: the folders whose section is folded away
  let query = "";
  let searching = false; // a search put there from outside (the keyboard cursor)
  let cursor = null;
  let shownCursor = null; // the cursor as of the last redraw
  let dragging = null;
  let dragIds = []; // everything the current drag carries (the selection, or just the row)
  let undoTimer = null;
  let index = new Map(); // id -> { node, parent, at }
  let order = []; // the ids of the rows on screen, top to bottom
  const selected = new Set();
  let anchor = null;

  const remember = () => write(embedded ? { expanded: [...expanded].slice(-400), folded: [...folded].slice(-100) } : { scope, expanded: [...expanded].slice(-400) });

  // ---- parts ------------------------------------------------------------

  const back = h("button", { class: "tool", title: "Back to your tabs (Esc)", "aria-label": "Back to your tabs", onclick: () => api.hide() }, icon("back", { size: 18 }));
  const newFolder = h("button", { class: "tool make", title: "New folder here", "aria-label": "New folder here", onclick: () => makeFolder(null) }, icon("folderPlus", { size: 18 }));
  const search = h("input", { type: "text", class: "search-input marks-search", placeholder: "Search all bookmarks", spellcheck: "false", autocomplete: "off", "aria-label": "Search bookmarks" });
  const status = h("span", { class: "search-status", "aria-live": "polite" });
  const head = h("div", { class: "marks-head" }, back, h("span", { class: "marks-title" }, "Bookmarks"), h("span", { class: "spacer" }), newFolder);
  const box = h("div", { class: "search-box marks-box" }, icon("search", { size: 14, cls: "search-glass" }), search, status);
  const scopes = h("div", { class: "marks-scopes", role: "tablist", "aria-label": "Bookmark folders" });
  const list = h("div", { class: "marks-list", role: "tree", tabindex: "0", "aria-label": "Bookmarks" });
  const undo = h("div", { class: "marks-undo", role: "status", hidden: true });
  const hint = h("div", { class: "marks-hint" }, "Ctrl-click: select · Shift-click: range · middle-click: behind · right-click: more");
  const selbar = h("div", { class: "marks-sel", role: "status", hidden: true });
  // Embedded: a header that folds the list away, and a button for a new folder, instead of the manager's controls.
  const fold = h("button", { class: "pm-fold", "aria-expanded": "true", onclick: () => setFolded(!folded.has(scope)) });
  const pmCount = h("span", { class: "count" });
  const pmTitle = h("span", { class: "pm-title" }, "Bookmarks");
  fold.append(h("span", { class: "twisty has open" }, twistyIcon()), icon("bookmark", { size: 14 }), pmTitle, pmCount);
  const pmNew = h("button", { class: "tool make", title: "New folder here", "aria-label": "New folder here", onclick: () => makeFolder(null) }, icon("folderPlus", { size: 16 }));
  const pmHead = h("div", { class: "pm-head" }, fold, pmNew);
  if (embedded) root.replaceChildren(pmHead, list, selbar, undo);
  else root.replaceChildren(head, h("div", { class: "marks-controls" }, box, scopes), list, selbar, hint, undo);

  // ---- what is shown ----------------------------------------------------

  const rootsById = () => new Map((data?.roots ?? []).map((r) => [r.id, r]));
  const findFolder = (list, id) => {
    for (const n of list ?? []) {
      if (n.id === id) return n;
      if (n.type === "folder") { const hit = findFolder(n.children, id); if (hit) return hit; }
    }
    return null;
  };
  const scopeRoot = () => (embedded ? findFolder(data?.roots, scope) : rootsById().get(scope) ?? null);

  // Where things go when you drop on the empty part of the list, or press "new folder".
  const scopeParentId = () => scope;

  function visibleItems() {
    if (!data) return { items: [], filter: null };
    const filter = query.trim() ? { ...filterTree(data.roots, query) } : null;
    // Searching looks everywhere: each built-in folder is a group of results.
    const order = SCOPES.map(([id]) => id);
    const items = filter ? data.roots.filter((r) => r.children?.length).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : (scopeRoot()?.children ?? []);
    return { items, filter: filter?.keep ? filter : null };
  }

  // Favicons Grove already has (the sites of open tabs first, then what it remembers and looked up); which pages
  // are open right now; and which one the tab you are looking at is on.
  let known = {}; // site -> icon, from favicons:lookup
  function knowledge() {
    const st = getState();
    const icons = new Map(Object.entries(known));
    const live = [];
    for (const n of Object.values(st?.nodes ?? {})) {
      if (n.type !== "tab" || !n.url) continue;
      const site = siteOf(n.url);
      if (n.favIconUrl && site) {
        icons.set(site, n.favIconUrl);
        if (!n.private) known[site] = n.favIconUrl; // kept for after the tab is closed, until the next lookup replaces it
      }
      if (n.tabId != null) live.push(n.url);
    }
    const here = st?.nodes?.[st?.activeNodes?.[getWindowId()]]?.url ?? null;
    return { icons, live, here };
  }

  // The addresses of the bookmarks whose site has no icon yet, the folder you are looking at first.
  function bareUrls() {
    const mine = scopeRoot();
    const seenSites = new Set();
    const out = [];
    const walk = (n) => {
      if (n.type === "folder") return (n.children ?? []).forEach(walk);
      const site = n.url && siteOf(n.url);
      if (site && !known[site] && !seenSites.has(site)) { seenSites.add(site); out.push(n.url); }
    };
    for (const r of [mine, ...(data?.roots ?? [])]) if (r) walk(r);
    return out;
  }

  // Learn the icons that are remembered, then ask for the rest to be looked up in the background, a batch at a time.
  let filling = false;
  async function refreshIcons(rounds = 4) {
    if (!data) return;
    const urls = [];
    const collect = (n) => (n.type === "folder" ? (n.children ?? []).forEach(collect) : n.url && urls.push(n.url));
    (data.roots ?? []).forEach(collect);
    try {
      const got = await cmd("favicons:lookup", { urls });
      if (JSON.stringify(got) !== JSON.stringify(known)) { known = got; if (open) render(); }
    } catch { return; }
    if (filling) return;
    filling = true;
    try {
      for (let i = 0; i < rounds && open; i++) {
        const todo = bareUrls();
        if (!todo.length) break;
        const r = await cmd("favicons:fill", { urls: todo });
        if (!r?.tried) break;
        known = await cmd("favicons:lookup", { urls });
        if (open) render();
      }
    } catch { /* the lookup is a nicety: never a message */ } finally {
      filling = false;
    }
  }

  function flatten(items, filter, depth, parent, out) {
    items.forEach((node, at) => {
      if (filter && !filter.keep.has(node.id)) return;
      index.set(node.id, { node, parent, at });
      out.push({ node, depth });
      const showKids = node.type === "folder" && (filter ? true : expanded.has(node.id));
      if (showKids) flatten(node.children ?? [], filter, depth + 1, node, out);
    });
    return out;
  }

  function setFolded(want) {
    if (want) folded.add(scope); else folded.delete(scope);
    remember();
    render();
    onFold(scope, want); // the panel keeps it (browser storage here can be cleared when Firefox closes)
  }

  function render() {
    if (embedded) {
      const isFolded = folded.has(scope);
      fold.setAttribute("aria-expanded", String(!isFolded));
      fold.querySelector(".twisty").classList.toggle("open", !isFolded);
      list.hidden = isFolded;
      pmNew.hidden = isFolded;
      if (isFolded) { selected.clear(); selbar.hidden = true; }
      const here = scopeRoot();
      pmCount.textContent = here ? String(countLeaves(here.children)) : "";
      const owner = getState()?.panels?.find((p) => p.bookmarksFolder === scope);
      pmTitle.textContent = owner ? `${owner.name} bookmarks` : "Bookmarks";
    }
    scopes.replaceChildren(
      ...SCOPES.filter(([id]) => !OPTIONAL.has(id) || (rootsById().get(id)?.children?.length ?? 0) || scope === id).map(([id, label]) =>
        h("button", { class: "chip", role: "tab", "aria-selected": String(!query && scope === id), onclick: () => pick(id) }, label))
    );
    scopes.hidden = !!query.trim();
    const { items, filter } = visibleItems();
    index = new Map();
    const rows = flatten(items, filter, 0, scopeRoot() ?? null, []);
    const kept = list.scrollTop; // a redraw (a bookmark was added, something loaded) must not move the list
    const wanted = cursor;
    if (!rows.some((r) => r.node.id === cursor)) cursor = rows[0]?.node.id ?? null;
    // Only a cursor that was MOVED (arrow keys, a click) is brought into view. One that was merely reset
    // to the first row because its old row is gone is not a reason to scroll anywhere.
    const reveal = cursor === wanted && cursor !== shownCursor;
    shownCursor = cursor;
    order = rows.map((r) => r.node.id);
    for (const id of [...selected]) if (!index.has(id)) selected.delete(id); // gone, or no longer on screen
    if (anchor && !index.has(anchor)) anchor = null;
    const { icons, live, here } = knowledge();
    const terms = filter?.terms ?? [];
    status.textContent = !filter ? "" : rows.length ? `${rows.filter((r) => r.node.type !== "folder").length} found` : "No matches";
    status.classList.toggle("none", !!filter && !rows.length);

    if (!data) {
      list.replaceChildren(h("div", { class: "empty" }, loading ? "Loading bookmarks…" : "Bookmarks are not available."));
      return;
    }
    if (embedded && !scopeRoot()) {
      list.replaceChildren(h("div", { class: "empty" }, "This bookmarks folder is gone."));
      return;
    }
    if (!rows.length) {
      list.replaceChildren(h("div", { class: "empty" },
        embedded ? "Empty. Drag a tab here, or right-click a tab and choose Bookmark." :
        filter ? "Nothing matches." :
        "Empty. Right-click a tab, a branch or a folder in the tab list and choose Bookmark (a branch keeps its shape as a folder), drag a link here, or press the folder button."));
      return;
    }
    list.replaceChildren(...rows.map(({ node, depth }) => row(node, depth, icons, live, terms, here)));
    list.scrollTop = kept;
    if (reveal) list.querySelector(".cursor")?.scrollIntoView({ block: "nearest" });
    paintSelection();
  }

  // ---- selection (as with tabs) -----------------------------------------

  function paintSelection() {
    list.querySelectorAll(".mrow").forEach((el) => el.classList.toggle("selected", selected.has(el.dataset.id)));
    selbar.hidden = !selected.size;
    if (!selected.size) return selbar.replaceChildren();
    selbar.replaceChildren(
      h("span", {}, `${selected.size} selected`),
      h("span", { class: "hint" }, selected.size > 1 ? "Right-click for actions" : "Ctrl-click adds more, Shift-click selects a range"),
      h("button", { class: "tool", title: "Clear selection (Esc)", "aria-label": "Clear selection", onclick: clearSelection }, icon("close", { size: 14 }))
    );
  }
  function clearSelection() {
    if (!selected.size) return false;
    selected.clear();
    anchor = null;
    paintSelection();
    return true;
  }
  function toggleSelect(id) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    anchor = id;
    cursor = id;
    paintSelection();
    markCursor();
  }
  function selectRange(id) {
    const from = order.indexOf(anchor ?? cursor ?? id);
    const to = order.indexOf(id);
    if (from < 0 || to < 0) return toggleSelect(id);
    selected.clear();
    for (const rid of order.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(rid);
    cursor = id;
    paintSelection();
    markCursor();
  }
  function markCursor() {
    list.querySelectorAll(".mrow").forEach((el) => {
      el.classList.toggle("cursor", el.dataset.id === cursor);
      el.classList.toggle("hit-current", el.dataset.id === cursor);
    });
    list.querySelector(".cursor")?.scrollIntoView({ block: "nearest" });
  }

  // What the selection stands for, in screen order: a chosen folder includes what is in it, so what is
  // inside a chosen folder is not counted again.
  function chosen() {
    const ids = order.filter((id) => selected.has(id));
    return ids.filter((id) => {
      for (let p = index.get(id)?.parent; p; p = index.get(p.id)?.parent) if (selected.has(p.id)) return false;
      return true;
    }).map((id) => nodeOf(id)).filter(Boolean);
  }
  const leavesOf = (node) => (node.type === "folder" ? (node.children ?? []).flatMap(leavesOf) : node.url ? [node] : []);

  function row({ id, title, url, type, children }, depth, icons, live, terms, here) {
    const folder = type === "folder";
    const isOpen = folder && (terms.length || expanded.has(id));
    const label = title || (folder ? "Untitled folder" : url);
    const onThisPage = !folder && !!here && samePage(here, url); // the tab you are looking at is this bookmark
    const hidesIt = folder && !!here && !isOpen && leavesOf({ type, children }).some((n) => samePage(here, n.url)); // ... inside this folded folder
    const el = h("div", {
      class: `row mrow${folder ? " is-folder" : ""}${id === cursor ? " cursor hit-current" : ""}${!folder && live.some((u) => samePage(u, url)) ? " is-open" : ""}${onThisPage ? " is-here" : ""}${hidesIt ? " has-here" : ""}`,
      role: "treeitem", "aria-current": onThisPage ? "page" : null, "aria-level": String(depth + 1), "aria-expanded": folder ? String(!!isOpen) : null,
      draggable: "true", dataset: { id }, title: folder ? label : `${label}\n${url}`,
      style: { paddingLeft: `${4 + depth * 14}px` },
    });
    const twisty = h("span", { class: `twisty${folder ? " has" : ""}${isOpen ? " open" : ""}` }, folder ? twistyIcon() : null);
    const mark = folder ? icon("folder", { cls: "folder-icon" }) : favicon({ url, favIconUrl: icons.get(siteOf(url)) });
    const text = h("span", { class: "title" });
    text.append(...(terms.length ? highlight(label, terms).map((p) => (p.hit ? h("mark", {}, p.text) : p.text)) : [label]));
    el.append(twisty, mark, text);
    if (folder) el.append(h("span", { class: "where" }, String(countLeaves(children))));
    else el.append(h("span", { class: "where" }, siteOf(url) || hostOf(url)));
    if (!folder) el.append(h("span", { class: "live-dot", title: "Open in a tab now", "aria-hidden": "true" }));
    return el;
  }

  const countLeaves = (list) => (list ?? []).reduce((n, c) => n + (c.type === "folder" ? countLeaves(c.children) : 1), 0);

  // ---- loading ----------------------------------------------------------

  let again = false;
  async function load() {
    if (loading) { again = true; return; }
    loading = true;
    try {
      data = await cmd("bookmarks:tree");
    } catch (err) {
      data = null;
      toast(err.message);
    } finally {
      loading = false;
    }
    if (open) { render(); refreshIcons(); }
    if (again) { again = false; load(); }
  }

  function pick(id) {
    clearSelection();
    scope = id;
    remember();
    render();
    list.scrollTop = 0; // another folder of bookmarks: from its top
  }

  // ---- doing things ----------------------------------------------------

  const windowId = () => getWindowId();
  const nodeOf = (id) => index.get(id)?.node ?? null;

  function openNode(node, mode = "tab") {
    if (node.type === "folder") return toggle(node.id);
    return run("bookmarks:open", { id: node.id, windowId: windowId(), mode, ...(embedded ? { here: true } : {}) });
  }

  function toggle(id, force) {
    const want = force ?? !expanded.has(id);
    if (want) expanded.add(id); else expanded.delete(id);
    remember();
    render();
  }

  async function makeFolder(parentId) {
    const name = await askText("Folder name", "New folder");
    if (!name) return;
    const into = parentId ?? scopeParentId();
    const id = await run("bookmarks:create", { parentId: into, title: name });
    if (parentId) expanded.add(parentId);
    if (id) cursor = id;
    remember();
  }

  async function rename(node) {
    const name = await askText(node.type === "folder" ? "Folder name" : "Name", node.title);
    if (name != null) run("bookmarks:update", { id: node.id, title: name });
  }

  async function readdress(node) {
    const url = await askText("Address", node.url);
    if (url && url !== node.url) run("bookmarks:update", { id: node.id, url });
  }

  async function remove(node) {
    const next = [...list.querySelectorAll(".mrow")].map((r) => r.dataset.id);
    const at = next.indexOf(node.id);
    cursor = next[at + 1] ?? next[at - 1] ?? null;
    const ok = await run("bookmarks:remove", { id: node.id });
    if (!ok) return toast("That one cannot be deleted");
    offerUndo(node.type === "folder" ? `Deleted the folder “${node.title || "Untitled"}” and what was in it` : `Deleted “${node.title || node.url}”`);
  }

  function offerUndo(message) {
    clearTimeout(undoTimer);
    undo.hidden = false;
    undo.replaceChildren(
      h("span", {}, message),
      h("button", { class: "primary", onclick: async () => { undo.hidden = true; await run("bookmarks:undo"); } }, "Undo")
    );
    undoTimer = setTimeout(() => { undo.hidden = true; }, 5000);
  }

  function menuFor(e, node) {
    const folder = node.type === "folder";
    const items = folder
      ? [
          { label: "Open as saved tabs (not loaded)", onSelect: () => run("bookmarks:openFolder", { id: node.id, windowId: windowId() }) },
          { label: "Open and load all", onSelect: () => run("bookmarks:openFolder", { id: node.id, windowId: windowId(), loaded: true }) },
          { separator: true },
          { label: "New folder inside…", onSelect: () => makeFolder(node.id) },
        ]
      : [
          { label: "Open", onSelect: () => openNode(node) },
          { label: "Open behind this tab", onSelect: () => openNode(node, "background") },
          { label: "Open as child of this tab", onSelect: () => openNode(node, "child") },
          { separator: true },
          { label: "Copy address", onSelect: () => navigator.clipboard?.writeText(node.url).then(() => toast("Address copied"), () => toast("Could not copy")) },
        ];
    showMenu(e, [
      ...items,
      ...(folder ? [] : [{ label: "Change address…", onSelect: () => readdress(node) }]),
      { label: "Rename…", onSelect: () => rename(node) },
      { separator: true },
      { label: folder ? "Delete folder and contents" : "Delete", danger: true, onSelect: () => remove(node) },
    ]);
  }

  // ---- the selection's menu ----------------------------------------------

  async function openAll(nodes, mode) {
    const leaves = nodes.flatMap(leavesOf);
    if (!leaves.length) return toast("Nothing to open there");
    if (leaves.length > 15 && !(await askConfirm(`Open ${leaves.length} bookmarks?`, "Open"))) return;
    for (const n of leaves) await run("bookmarks:open", { id: n.id, windowId: windowId(), mode });
  }

  async function moveTo(nodes) {
    const first = nodes[0];
    const pick = await pickBookmarkFolder({ title: `Move ${nodes.length} item${nodes.length === 1 ? "" : "s"} to…`, initial: index.get(first?.id)?.parent?.id ?? scope });
    if (!pick) return;
    const r = await run("bookmarks:moveMany", { ids: nodes.map((n) => n.id), parentId: pick.id });
    expanded.add(pick.id);
    remember();
    if (r?.skipped) toast(`${r.moved} moved, ${r.skipped} could not go there`);
  }

  async function removeAll(nodes) {
    const ok = await run("bookmarks:remove", { ids: nodes.map((n) => n.id) });
    if (!ok) return toast("Those cannot be deleted");
    const folders = nodes.filter((n) => n.type === "folder").length;
    clearSelection();
    offerUndo(`Deleted ${nodes.length} item${nodes.length === 1 ? "" : "s"}${folders ? " and what was in the folders" : ""}`);
  }

  function menuForSelection(e) {
    const nodes = chosen();
    const pages = nodes.flatMap(leavesOf).length;
    const folders = nodes.filter((n) => n.type === "folder");
    const addresses = nodes.flatMap(leavesOf).map((n) => n.url).join("\n");
    const items = [
      { heading: `${selected.size} item${selected.size === 1 ? "" : "s"} selected` },
      ...(pages ? [
        { label: `Open ${pages} bookmark${pages === 1 ? "" : "s"} behind this tab`, onSelect: () => openAll(nodes, "background") },
        { label: `Open ${pages} bookmark${pages === 1 ? "" : "s"} as children of this tab`, onSelect: () => openAll(nodes, "child") },
      ] : []),
      ...folders.map((f) => ({ label: `Open “${f.title || "Untitled folder"}” as saved tabs (not loaded)`, onSelect: () => run("bookmarks:openFolder", { id: f.id, windowId: windowId() }) })).slice(0, 3),
      { separator: true },
      { label: "Move to…", onSelect: () => moveTo(nodes) },
      ...(pages ? [{ label: "Copy addresses", onSelect: () => navigator.clipboard?.writeText(addresses).then(() => toast(`${pages} address${pages === 1 ? "" : "es"} copied`), () => toast("Could not copy")) }] : []),
      { separator: true },
      { label: `Delete ${selected.size} item${selected.size === 1 ? "" : "s"}`, danger: true, onSelect: () => removeAll(nodes) },
    ];
    showMenu(e, items);
  }

  // ---- mouse ------------------------------------------------------------

  const rowOf = (e) => e.target.closest?.(".mrow");

  list.addEventListener("click", (e) => {
    const r = rowOf(e);
    if (!r) return;
    const node = nodeOf(r.dataset.id);
    if (!node) return;
    if (e.ctrlKey || e.metaKey) return toggleSelect(node.id);
    if (e.shiftKey) return selectRange(node.id);
    clearSelection();
    cursor = node.id;
    if (node.type === "folder") return toggle(node.id);
    openNode(node, "tab");
    render();
  });
  // A click on empty space drops the selection.
  list.addEventListener("click", (e) => { if (!rowOf(e)) clearSelection(); });
  // A double-click is two clicks (it opens the page, as one does); this only makes sure the row stays the one in use.
  list.addEventListener("dblclick", (e) => {
    const id = rowOf(e)?.dataset.id;
    if (id && cursor !== id) { cursor = id; markCursor(); }
  });
  list.addEventListener("auxclick", (e) => {
    const r = rowOf(e);
    const node = r && nodeOf(r.dataset.id);
    if (e.button === 1 && node && node.type !== "folder") { e.preventDefault(); cursor = node.id; markCursor(); openNode(node, "background"); }
  });
  list.addEventListener("contextmenu", (e) => {
    const r = rowOf(e);
    const node = r && nodeOf(r.dataset.id);
    if (!node) return;
    e.preventDefault();
    cursor = node.id;
    if (selected.size > 1 && selected.has(node.id)) return menuForSelection(e);
    clearSelection();
    menuFor(e, node);
  });

  // Right-click anywhere else in the bookmarks (the empty part of the list, its header, an empty folder's hint):
  // make a folder there, where a drop on the empty part would land. Rows have their own menu, and text fields keep the browser's.
  root.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented || e.target.closest?.("input, textarea")) return;
    e.preventDefault();
    showMenu(e, [{ label: "New folder…", onSelect: () => makeFolder(null) }]);
  });

  // ---- drag and drop ----------------------------------------------------

  const clearDrop = () => list.querySelectorAll(".drop-before,.drop-after,.drop-inside").forEach((x) => x.classList.remove("drop-before", "drop-after", "drop-inside"));
  const within = (id, ancestorId) => {
    for (let p = index.get(id)?.parent; p; p = index.get(p.id)?.parent) if (p.id === ancestorId) return true;
    return false;
  };

  // Where a drop at this pointer lands: { parentId, at } (at null = the end), and which marker to draw.
  function spotFor(e, r) {
    if (!r) return { parentId: scopeParentId(), at: null, mark: null, target: null };
    const info = index.get(r.dataset.id);
    const box = r.getBoundingClientRect();
    const f = (e.clientY - box.top) / box.height;
    const folder = info.node.type === "folder";
    const parentId = info.parent?.id ?? scopeParentId();
    if (folder && f > 0.28 && f < 0.72) return { parentId: info.node.id, at: null, mark: "drop-inside", target: r };
    return f < 0.5 ? { parentId, at: info.at, mark: "drop-before", target: r } : { parentId, at: info.at + 1, mark: "drop-after", target: r };
  }

  list.addEventListener("dragstart", (e) => {
    const r = rowOf(e);
    if (!r) return;
    dragging = r.dataset.id;
    // The row you picked up is the one you last used, wherever it ends up (another page, the tab list, here).
    cursor = dragging;
    markCursor();
    // Dragging one of several selected rows carries them all.
    dragIds = selected.size > 1 && selected.has(dragging) ? chosen().map((n) => n.id) : [dragging];
    const node = nodeOf(dragging);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-grove-bookmark", dragging);
    if (node?.url) { e.dataTransfer.setData("text/uri-list", node.url); e.dataTransfer.setData("text/plain", node.url); }
    r.classList.add("dragging");
  });
  list.addEventListener("dragend", () => { dragging = null; clearDrop(); list.querySelector(".dragging")?.classList.remove("dragging"); });
  // Tabs dragged out of the tab list (embedded only): dropping them here bookmarks them.
  const fromTabs = () => (embedded && !dragging ? getDraggingIds() : []);

  list.addEventListener("dragover", (e) => {
    const tabs = fromTabs();
    const external = !dragging && !tabs.length && isExternal(e.dataTransfer);
    if (!dragging && !external && !tabs.length) return;
    const r = rowOf(e);
    if (dragging && r && dragIds.some((id) => r.dataset.id === id || within(r.dataset.id, id))) return clearDrop();
    e.preventDefault();
    e.dataTransfer.dropEffect = external || tabs.length ? "copy" : "move";
    const spot = spotFor(e, r);
    clearDrop();
    spot.target?.classList.add(spot.mark);
  });
  list.addEventListener("dragleave", (e) => { if (!list.contains(e.relatedTarget)) clearDrop(); });
  // Dropped on the header (also while the list is folded): into the top of this folder.
  pmHead.addEventListener("dragover", (e) => {
    if (!embedded || (!fromTabs().length && !(!dragging && isExternal(e.dataTransfer)))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    pmHead.classList.add("drop-target");
  });
  pmHead.addEventListener("dragleave", () => pmHead.classList.remove("drop-target"));
  pmHead.addEventListener("drop", (e) => {
    pmHead.classList.remove("drop-target");
    e.preventDefault();
    finishDrop(e, { parentId: scopeParentId(), at: null });
  });

  list.addEventListener("drop", (e) => {
    const r = rowOf(e);
    const spot = spotFor(e, r);
    clearDrop();
    finishDrop(e, spot, r);
  });

  async function finishDrop(e, spot, r = null) {
    const tabs = fromTabs();
    if (tabs.length) {
      e.preventDefault();
      if (spot.parentId && spot.mark === "drop-inside") expanded.add(spot.parentId);
      folded.delete(scope);
      remember();
      render();
      await run("bookmarks:save", { ids: tabs, parentId: spot.parentId, ...(spot.at != null ? { index: spot.at } : {}), windowId: windowId() });
      return;
    }
    if (dragging) {
      e.preventDefault();
      const ids = dragIds;
      dragging = null;
      dragIds = [];
      if (r && ids.some((id) => r.dataset.id === id || within(r.dataset.id, id))) return;
      if (spot.parentId && spot.mark === "drop-inside") expanded.add(spot.parentId);
      // They land together, in the order shown, before the sibling the pointer was on.
      await run("bookmarks:moveMany", { ids, parentId: spot.parentId, ...(spot.at != null ? { index: spot.at } : {}) });
      return;
    }
    if (!isExternal(e.dataTransfer)) return;
    e.preventDefault();
    const { links } = readLinks(e.dataTransfer);
    let at = spot.at;
    for (const l of links) {
      const made = await run("bookmarks:create", { parentId: spot.parentId, title: l.title || hostOf(l.url) || l.url, url: l.url, ...(at != null ? { index: at++ } : {}) });
      if (made) cursor = made; // the one just dropped in is the one last used
    }
    if (links.length) toast(`${links.length} bookmark${links.length === 1 ? "" : "s"} added`);
  }

  // ---- keyboard ---------------------------------------------------------

  search.addEventListener("input", () => { query = search.value; clearSelection(); render(); });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) { search.value = ""; query = ""; render(); } else list.focus(); }
    else if (e.key === "ArrowDown" || e.key === "Enter" && !query) { e.preventDefault(); list.focus(); }
    else if (e.key === "Enter") { e.preventDefault(); const n = nodeOf(cursor); if (n) openNode(n); }
  });

  list.addEventListener("keydown", (e) => {
    const ids = [...list.querySelectorAll(".mrow")].map((r) => r.dataset.id);
    const at = ids.indexOf(cursor);
    const node = nodeOf(cursor);
    const go = (i) => { cursor = ids[Math.max(0, Math.min(ids.length - 1, i))] ?? null; render(); };
    // Shift with an arrow extends the selection from where it started.
    const extend = (i) => {
      if (!ids.length) return;
      if (anchor == null || !ids.includes(anchor)) anchor = cursor ?? ids[0];
      const to = ids[Math.max(0, Math.min(ids.length - 1, i))];
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(to)].sort((x, y) => x - y);
      selected.clear();
      ids.slice(a, b + 1).forEach((id) => selected.add(id));
      cursor = to;
      render();
    };
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") { e.preventDefault(); ids.forEach((id) => selected.add(id)); paintSelection(); return; }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); return extend(at + (e.key === "ArrowDown" ? 1 : -1)); }
    switch (e.key) {
      case " ": if (node) { e.preventDefault(); toggleSelect(node.id); } return;
      case "ArrowDown": e.preventDefault(); return go(at + 1);
      case "ArrowUp": e.preventDefault(); return go(at - 1);
      case "Home": e.preventDefault(); return go(0);
      case "End": e.preventDefault(); return go(ids.length - 1);
      case "ArrowRight":
        if (node?.type === "folder") { e.preventDefault(); if (!expanded.has(node.id)) toggle(node.id, true); else go(at + 1); }
        return;
      case "ArrowLeft": {
        if (!node) return;
        e.preventDefault();
        if (node.type === "folder" && expanded.has(node.id)) return toggle(node.id, false);
        const parent = index.get(node.id)?.parent;
        if (parent && index.has(parent.id)) { cursor = parent.id; render(); }
        return;
      }
      case "Enter": if (node) { e.preventDefault(); openNode(node, e.ctrlKey || e.metaKey ? "background" : e.shiftKey ? "child" : "tab"); } return;
      case "F2": if (node) { e.preventDefault(); rename(node); } return;
      case "Delete":
        if (selected.size > 1) { e.preventDefault(); removeAll(chosen()); }
        else if (node) { e.preventDefault(); remove(node); }
        return;
      case "Escape":
        if (document.getElementById("menu")?.hidden === false) return;
        e.preventDefault();
        if (!clearSelection()) { if (embedded) document.getElementById("tree")?.focus(); else api.hide(); } // the first Esc puts the selection away, the next leaves
        return;
      case "/": e.preventDefault(); search.focus(); search.select(); return;
    }
  });

  // ---- the part the sidebar sees ---------------------------------------

  const api = {
    isOpen: () => open,
    el: list,
    show() {
      if (open) return;
      open = true;
      root.hidden = false;
      document.body.classList.add("marks-open");
      onToggle(true);
      render(); // what we have, now; fresh data a moment later
      load();
      list.focus({ preventScroll: true });
    },
    hide() {
      if (!open) return;
      open = false;
      root.hidden = true;
      document.body.classList.remove("marks-open");
      undo.hidden = true;
      onToggle(false);
    },
    toggle() { open ? api.hide() : api.show(); },
    // Embedded: show this bookmark folder (null hides the section). Changing to another folder starts from the top.
    // `isFolded` is what the panel has saved for this section; null leaves what this view remembers.
    setFolder(id, isFolded = null) {
      let foldChanged = false;
      if (id && isFolded != null && folded.has(id) !== !!isFolded) {
        if (isFolded) folded.add(id); else folded.delete(id);
        remember();
        foldChanged = true;
      }
      if (id === scope && open === !!id) { if (foldChanged) render(); return; }
      const changedFolder = id !== scope;
      scope = id;
      open = !!id;
      root.hidden = !id;
      if (changedFolder) { selected.clear(); anchor = null; cursor = null; }
      if (!id) return;
      render();
      if (changedFolder) { list.scrollTop = 0; load(); }
    },
    focusSearch() { api.show(); search.focus(); search.select(); },
    // The selection, as the keyboard cursor works it (Shift, V, v).
    toggleSelect,
    selectSpan(ids) {
      selected.clear();
      for (const id of ids) selected.add(id);
      anchor = ids[0] ?? null;
      paintSelection();
    },
    selectedIds: () => order.filter((id) => selected.has(id)),
    clearSelection,
    // The search as the keyboard cursor sets it, without taking the keyboard. null: not searching.
    query: () => (query || searching ? query : null),
    setQuery(text) {
      searching = text !== null;
      search.value = query = text ?? "";
      clearSelection();
      render();
    },
    // The bookmarks changed somewhere: fetch again, if anyone is looking.
    changed() { if (open) load(); },
    // The tabs changed (icons, which pages are open): redraw from what we have.
    redraw() { if (open && data) render(); },
  };
  return api;
}
