// Sidebar entry: composes the panel bar, breadcrumb, toolbar, tree view and note
// editor around a single state object pushed from the background.

import { connect, h, run } from "./ui/client.js";
import { createTreeView, viewOf } from "./ui/tree-view.js";
import { createPanelBar } from "./ui/panel-bar.js";
import { createBreadcrumb } from "./ui/breadcrumb.js";
import { createContextMenu } from "./ui/context-menu.js";
import { createNewTabMenu } from "./ui/new-tab-menu.js";
import { createFolderContainers } from "./ui/folder-containers.js";
import { createNoteEditor } from "./ui/note-editor.js";
import { createSearchBar } from "./ui/search-bar.js";
import { askText } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import { createHover } from "./ui/hover.js";
import { createBookmarksView } from "./ui/bookmarks-view.js";
import { createTreeMenuHost } from "./ui/tree-menu-host.js";
import { followTheme } from "./ui/theme.js";

let windowId = null;
let incognito = false;
let state = null;

const $ = (id) => document.getElementById(id);
let theme = null; // the Firefox theme's colours, once the window is known
// While the keyboard cursor looks at another panel or folder (gt, gs), the sidebar is drawn as if the window were
// there; nothing has switched.
let looking = null; // { panelId, folderId }
const getState = () => (looking && state
  ? { ...state, views: { ...state.views, [windowId]: looking }, activePanels: { ...state.activePanels, [windowId]: looking.panelId } }
  : state);
function look(view) {
  looking = view;
  renderAll();
}
const getWindowId = () => windowId;

const menu = createContextMenu({
  root: $("menu"),
  getContainers: () => tree.getContainers(),
  getWindowId,
  onFolderContainers: (id) => folderContainers.show(id),
});
const folderContainers = createFolderContainers({ getState, getContainers: () => tree.getContainers() });

// A note opens in a pane under the list; the tabs stay in view while you read it.
const editor = createNoteEditor({
  root: $("note"),
  splitter: $("splitter"),
  list: $("tree"),
  onChange: () => tree.render(), // marks (or unmarks) the open note in the list
});

const tree = createTreeView({
  root: $("tree"),
  getState,
  getWindowId,
  openMenu: (e, id, ids) => menu.openForNode(e, id, ids, ids ? () => tree.clearSelection() : null),
  onSelectionChange: (n) => updateSelectionBar(n),
  peekRoot: $("peek"),
  onPeekChange: (id) => bar.setPeeking(id),
  openNote: (id) => editor.open(id),
  getOpenNoteId: () => (editor.isOpen() ? editor.currentId() : null),
  getQuery: () => search.query(),
  onResults: ({ count, searching }) => search.setCount(count, searching),
  onOpenFolder: () => search.close(), // going into a folder from the results ends the search
});

// The picture and text that appear when you rest on a tab (settings → hover).
const hover = createHover({ root: $("tree"), card: $("preview"), getState, getWindowId });

// The tree menu, over the sidebar (the shortcut, with "in the sidebar" chosen in settings). Made before anything
// else listens for keys, so that while it is up the keys are its own.
const treeMenu = createTreeMenuHost({ root: $("treemenu"), bar: $("kbbar"), getState, getWindowId, look, tree, menu, search: () => search, marks: () => marks, pmarks: () => pmarks });

// Collapsed until asked for. The list filters itself; the bar only holds the field.
const search = createSearchBar({
  root: $("searchbar"),
  redirect: () => { if (!marks.isOpen()) return false; marks.focusSearch(); return true; },
  onChange: () => tree.render(),
  onMove: (d) => tree.moveCursor(d),
  onEnter: () => tree.activateCursor(),
  onToggle: (on) => {
    $("toolbar").querySelector(".search-toggle")?.setAttribute("aria-pressed", String(on));
    tree.render();
  },
});

// Firefox's bookmarks, in place of the tab list while open (button in the toolbar, or Ctrl+B in here).
const marks = createBookmarksView({
  root: $("marks"),
  getState,
  getWindowId,
  showMenu: (e, items) => menu.show(e, items),
  onToggle: (on) => $("toolbar").querySelector(".marks-toggle")?.setAttribute("aria-pressed", String(on)),
});
// The panel's own bookmarks: one real bookmark folder shown above the tabs, when the panel is set to.
const pmarks = createBookmarksView({
  root: $("pmarks"),
  embedded: true,
  getState,
  getWindowId,
  getDraggingIds: () => tree.getDraggingIds(),
  showMenu: (e, items) => menu.show(e, items),
  // Folded or open is saved with the panel, so it is still so after a restart.
  onFold: (folderId, folded) => {
    const owner = getState()?.panels?.find((p) => p.bookmarksFolder === folderId);
    if (owner && owner.bookmarksFolded !== folded) run("panel:update", { id: owner.id, bookmarksFolded: folded });
  },
});
// Choosing a panel is going back to your tabs.
$("panelbar").addEventListener("click", () => marks.hide());

// A quiet reminder that several rows are selected, with a way out.
function updateSelectionBar(count) {
  const el = $("selbar");
  el.hidden = count < 1;
  if (count < 1) return el.replaceChildren();
  el.replaceChildren(
    h("span", {}, `${count} selected`),
    h("span", { class: "hint" }, count > 1 ? "Right-click for actions" : "Ctrl-click adds more, Shift-click selects a range"),
    h("button", { class: "tool", title: "Clear selection (Esc)", "aria-label": "Clear selection", onclick: () => tree.clearSelection() }, icon("close", { size: 14 }))
  );
}

const bar = createPanelBar({
  root: $("panelbar"),
  getState,
  getWindowId,
  getDraggingIds: () => tree.getDraggingIds(),
  showMenu: (e, items) => menu.show(e, items),
  onHoverPanel: (id) => tree.setPeek(id), // rest on a panel while dragging: see its tree
});

const crumbs = createBreadcrumb({
  root: $("crumbbar"),
  getState,
  getWindowId,
  getDraggingIds: () => tree.getDraggingIds(),
});

const view = () => viewOf(getState(), windowId);
const newTabMenu = createNewTabMenu({ showMenu: (e, items) => menu.show(e, items), getWindowId: () => windowId, getPanelId: () => view().panelId });

function toolButton(name, title, onclick, cls = "") {
  return h("button", { class: `tool ${cls}`.trim(), title, "aria-label": title, onclick }, icon(name, { size: 18 }));
}

// Where "new" things go, in words: the buttons say it in their tooltips.
function placeName() {
  const v = view();
  const folder = v.folderId ? state.nodes[v.folderId] : null;
  return folder ? `“${folder.name || "Folder"}”` : `“${state.panels.find((p) => p.id === v.panelId)?.name ?? "this panel"}”`;
}

function buildToolbar() {
  const el = $("toolbar");
  const inFolder = !!(state && view().folderId);
  const where = state ? placeName() : "here";
  el.replaceChildren(
    ...[
      // The one thing you do all day gets a label; the rarer ones are icons that say what they make.
      h("span", { class: "new-tab-group" },
        h("button", {
          class: "new-tab", title: `New tab in ${where} (right-click: search with an engine)`,
          onclick: () => run("tab:new", { windowId, panelId: view().panelId }),
          oncontextmenu: (e) => { e.preventDefault(); newTabMenu.open(e, e.currentTarget.parentElement); },
        }, icon("plus", { size: 14 }), h("span", { class: "label" }, "New tab")),
        h("button", {
          class: "new-tab-more", title: "Search with one of your search engines", "aria-label": "Search with an engine", "aria-haspopup": "menu",
          onclick: (e) => newTabMenu.open(e, e.currentTarget.parentElement),
        }, icon("chevron", { size: 14 }))),
      toolButton("folderPlus", `New folder in ${where}`, async () => {
        const name = await askText("Folder name", "New folder");
        if (name) run("folder:create", { name, windowId, panelId: view().panelId });
      }, "make"),
      inFolder
        ? toolButton("notePlus", `New note in ${where}`, async () => {
            const name = await askText("Note title", "Untitled note");
            if (!name) return;
            const id = await run("note:create", { folderId: view().folderId, name });
            if (id) editor.open(id);
          }, "make")
        : null,
      h("span", { class: "spacer" }),
      h("button", { class: "tool search-toggle", title: "Search this view (Ctrl+F)", "aria-label": "Search", "aria-pressed": String(search.isOpen()), onclick: () => search.toggle() }, icon("search", { size: 18 })),
      toolButton("collapseAll", "Collapse all", () => run("tree:collapseAll", { panelId: view().panelId })),
      toolButton("expandAll", "Expand all", () => run("tree:expandAll", { panelId: view().panelId })),
      h("button", { class: "tool marks-toggle", title: "Bookmarks", "aria-label": "Bookmarks", "aria-pressed": String(marks.isOpen()), onclick: () => marks.toggle() }, icon("bookmark", { size: 18 })),
      toolButton("gear", "Settings, rules and export", () => browser.runtime.openOptionsPage()),
    ].filter(Boolean)
  );
}

let toolbarKey = "";
function renderAll() {
  if (!state) return;
  bar.render();
  crumbs.render();
  if (looking && !state.panels.some((p) => p.id === looking.panelId)) looking = null;
  const v = view();
  // Rebuilt when you move to another panel or folder, so the tooltips name the right place.
  const key = `${v.panelId}:${v.folderId ?? ""}:${v.folderId ? state.nodes[v.folderId]?.name : state.panels.find((p) => p.id === v.panelId)?.name}`;
  if (key !== toolbarKey) {
    toolbarKey = key;
    buildToolbar();
  }
  search.setScope(v.folderId ? `in ${placeName()} and subfolders` : `in ${placeName()}`);
  tree.render();
  hover.refresh();
  marks.redraw();
  const panel = state.panels.find((p) => p.id === v.panelId);
  pmarks.setFolder(panel && !panel.private && panel.showBookmarks && panel.bookmarksFolder ? panel.bookmarksFolder : null, panel?.bookmarksFolded ?? null);
  pmarks.redraw();
  folderContainers.refresh();
  treeMenu.update();
  if (getWindowId() != null) theme ??= followTheme({ windowId: getWindowId() });
  theme?.(getState()?.settings?.appearance?.followTheme !== false);
}

async function main() {
  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+B: the bookmarks, as in Firefox's own sidebar shortcut.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); marks.toggle(); }
  });
  const win = await browser.windows.getCurrent();
  windowId = win.id;
  incognito = !!win.incognito;
  document.body.classList.toggle("private", incognito);
  connect((next) => {
    // The first state can arrive before the background has learned this window is private;
    // never draw a state meant for the other kind of window.
    if (!!next.private !== incognito) return;
    state = next;
    // Close the editor only if its note was deleted. Switching panel or folder
    // leaves it open: that is the point of having it beside the tabs.
    if (editor.isOpen() && !state.nodes[editor.currentId()]) editor.close();
    renderAll();
  }, {
    windowId,
    surface: "sidebar",
    onOther: (msg) => treeMenu.message(msg),
    // "/" pressed on a page: take the keyboard over to the search field.
    onSearch: () => {
      window.focus();
      marks.hide();
      search.show();
    },
    onBookmarks: () => { marks.changed(); pmarks.changed(); },
  });
  // The same keys as on a page (gt, t, H, ...), while the sidebar has the focus.
  globalThis.groveVimKeys?.install(window, {
    active: () => !!state?.settings?.vim?.enabled,
    scrolling: () => state?.settings?.vim?.scrollKeys !== false,
    scroll: (action, opts) => globalThis.groveVimKeys.scrollElement(marks.isOpen() ? marks.el : $("tree"), action, window, opts), // the list is what scrolls here
    send: (action) => (action === "search" ? (marks.isOpen() ? marks.focusSearch() : search.show()) : run("vim:do", { action, windowId })),
  });
}

main();
