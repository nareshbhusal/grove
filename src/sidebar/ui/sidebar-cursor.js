// A keyboard cursor over the sidebar as it normally is: the panel's bookmarks, the tabs and folders, or the bookmark
// view when that is open. It has no list of its own: it walks the rows on screen and does what clicking, folding,
// selecting or right-clicking them does, so whatever the sidebar shows, the keys reach. (The other two tree menus
// draw their own: switcher/.) The keys are in lib/cursor.js; "/" is cursor-find.js; the right-click menu and the
// dialogs are cursor-popups.js.
//
//   createSidebarCursor({ bar, getState, getWindowId, search, marks, pmarks, tree, menu, look, onClose })
//     -> { open, close, isOpen, update, key, step, say, passes }   the same shape as createTreeMenu, plus passes(e)
//
//   look(view | null)   show another panel or folder without the window going there (null: back to where you are)
//
// Folding here is the sidebar's own folding. Looking at another panel (gt, gs) or into or out of a folder (L, H)
// is only looking.

import { h, run, cmd, toast } from "./client.js";
import { viewOf } from "./tree-view.js";
import { createFind } from "./cursor-find.js";
import { createWebSearch } from "./cursor-websearch.js";
import { menuEl, menuFiltering, dialogEl, markMenu, menuKey, dialogKey } from "./cursor-popups.js";
import { digitsFor } from "../../lib/switcher.js";
import { press } from "../../lib/cursor.js";

const HINT = "j k move · ⇧↑↓ V v select · h l za fold · H L out, in · { } branch · gt gs panel · / n N find · f filter · s web search · a actions · Space open · x close · Esc back · ? hide this";
const FILTER_HINT = "↑ ↓ move · Enter open · Esc or Backspace on empty: back";
const FIND_HINT = "Enter keep · Esc back · ↑ ↓ earlier searches · Ctrl+S Ctrl+R next, previous match";
const WEB_HINT = "Enter new tab · Ctrl+Enter this tab · Tab completes a keyword · ↑ ↓ earlier · Esc back";
const MENU_HINT = "j k move · Enter choose · / filter · Esc close";
const MENU_FILTER_HINT = "↑ ↓ or Ctrl+J Ctrl+K move · Enter choose · Esc all items";
const ROWS = "#pmarks .pm-fold, #pmarks .mrow, #tree > .row";
const REPEATS = new Set(["up", "context", "extend", "next"]); // what a held key may do again and again

const $$ = (selector) => [...document.querySelectorAll(selector)].filter((el) => !el.closest("[hidden]"));

// Only ever write what has changed: the cursor watches the page, and must not set itself off.
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const setHidden = (el, hidden) => { if (el.hidden !== hidden) el.hidden = hidden; };

export function createSidebarCursor({ bar, getState, getWindowId, search, marks, pmarks, tree, menu, look, onClose }) {
  const note = h("div", { class: "kb-note", hidden: true });
  const line = h("div", { class: "kb-line", hidden: true });
  const engineList = h("div", { class: "kb-engines", hidden: true });
  const hint = h("div", { class: "kb-hint" });
  bar.replaceChildren(note, line, engineList, hint);

  let showing = false;
  let placed = false; // the cursor has been put somewhere
  let cursor = { key: null, at: 0 };
  let goal = null; // a row the cursor is waiting to see drawn
  let pending = "";
  let early = []; // keys and steps that arrived before the rows did
  let looking = null;
  let searched = false; // this cursor opened the filter, so it closes it
  let stepped = { from: null, dir: 0, at: 0 };
  let anchor = null; // where a selection by Shift or V began: a row key
  let base = []; // what was selected before it
  let visual = false;
  let awaiting = null; // keys pressed while the right-click menu is on its way

  const view = () => viewOf(getState(), getWindowId());
  const node = (id) => getState()?.nodes?.[id] ?? null;
  const rows = () => (marks.isOpen() ? $$("#marks .mrow") : $$(ROWS).filter((el) => !search.query().trim() || el.closest("#tree")));
  const holder = (group) => (group === "tree" ? tree : group === "marks" ? marks : pmarks);
  const items = () => rows().map(describe);

  const filtering = () => (marks.isOpen() ? marks.query() !== null : search.isOpen());
  const filterText = () => (marks.isOpen() ? marks.query() ?? "" : search.query());
  const setFilter = (text) => (marks.isOpen() ? marks.setQuery(text) : search.set(text));
  function unfilter() {
    if (marks.isOpen()) marks.setQuery(null);
    else search.close();
    searched = false;
  }

  function describe(el) {
    if (el.classList.contains("pm-fold")) return { el, key: "head", group: "own", level: 0, expanded: el.getAttribute("aria-expanded") === "true", type: "head" };
    const id = el.dataset.id;
    const bookmark = el.classList.contains("mrow");
    const open = el.getAttribute("aria-expanded");
    return {
      el,
      id,
      key: `${bookmark ? "mark" : "row"}:${id}`,
      group: bookmark ? (marks.isOpen() ? "marks" : "own") : "tree",
      level: Number(el.getAttribute("aria-level") ?? 1),
      expanded: open == null ? null : open === "true",
      type: bookmark ? (el.classList.contains("is-folder") ? "markFolder" : "mark") : node(id)?.type ?? "tab",
    };
  }

  const find = createFind({ getState, getView: view, rows: items, current: () => cursor.key, goTo: (key) => moveTo(key), filtering });
  const web = createWebSearch({ getState, getWindowId, repaint: () => words(), leave: () => onClose() });

  // Where the cursor starts: the tab you are on, or the folded row it is inside, else the first row of the tree.
  function start(list) {
    for (let id = getState()?.activeNodes?.[getWindowId()]; id; id = node(id)?.parentId) {
      const i = list.findIndex((x) => x.key === `row:${id}`);
      if (i >= 0) return i;
    }
    const first = list.findIndex((x) => x.group !== "own");
    return first >= 0 ? first : 0;
  }

  // The row went (folded away, closed): the folded row it is inside, else what stands where it stood.
  function near(list) {
    if (cursor.key == null) return start(list);
    if (cursor.key.startsWith("row:")) {
      for (let id = node(cursor.key.slice(4))?.parentId; id; id = node(id)?.parentId) {
        const i = list.findIndex((x) => x.key === `row:${id}`);
        if (i >= 0) return i;
      }
    }
    return Math.min(cursor.at, list.length - 1);
  }

  // Mark the row; the rows are drawn again often, so this is done again after each drawing.
  function paint({ scroll = false } = {}) {
    if (!showing) return;
    const list = items();
    for (const el of document.querySelectorAll(".kb-cursor")) el.classList.remove("kb-cursor");
    if (list.length) {
      let at = list.findIndex((x) => x.key === (goal ?? cursor.key));
      if (goal && at >= 0) {
        cursor = { key: goal, at };
        goal = null;
        scroll = true;
      } else if (!goal && at < 0) {
        at = near(list);
        scroll = true;
      }
      if (at >= 0) {
        cursor = { key: list[at].key, at };
        list[at].el.classList.add("kb-cursor");
        if (scroll) list[at].el.scrollIntoView({ block: "nearest" });
      }
    }
    find.paint(list);
    markMenu(0);
    words();
    if (awaiting && menuEl()) { // the menu has come: now the keys that were pressed for it
      const queued = awaiting;
      awaiting = null;
      for (const redo of queued) redo();
    }
    if (!placed && list.length) {
      placed = true;
      for (const redo of early.splice(0)) redo();
    }
  }

  const watcher = new MutationObserver(() => paint());

  // 1 to 9 open what Alt+ that number would.
  async function byNumber(digit) {
    const tabs = await browser.tabs.query({ windowId: getWindowId() });
    const byTab = new Map(Object.values(getState().nodes).filter((n) => n.tabId != null).map((n) => [n.tabId, n.id]));
    const hit = [...digitsFor(tabs, (id) => byTab.get(id))].find(([, d]) => d === digit);
    if (hit) await open(hit[0]);
  }

  const hints = () => getState()?.settings?.switcher?.hints !== false;

  function status() {
    if (web.typing()) return web.status();
    if (find.typing() || find.lit()) {
      const { text, typing, at, count: n } = find.status();
      if (typing || text) return `/${text}${typing ? "▏" : ""}    ${!text ? "" : n ? `${at || "–"} of ${n}` : "no match"}`;
    }
    if (visual) return "-- VISUAL --";
    return looking ? "Looking around · Esc goes back" : "";
  }

  function words() {
    if (!showing) return;
    const now = status();
    setText(line, now);
    setHidden(line, !now);
    const options = getState()?.settings?.quicksearch ?? {};
    const keys = web.typing() && options.showKeywords !== false ? web.keywords() : [];
    setText(engineList, keys.length ? `keywords: ${keys.join("  ")}` : "");
    setHidden(engineList, !keys.length);
    setText(hint, menuEl() ? (menuFiltering() ? MENU_FILTER_HINT : MENU_HINT) : web.typing() ? WEB_HINT : find.typing() ? FIND_HINT : filtering() ? FILTER_HINT : HINT);
    setHidden(hint, !hints() || (web.typing() && !menuEl() && options.showHelp === false));
    setHidden(bar, !now && !hints() && note.hidden);
  }

  function moveTo(key) {
    cursor = { key, at: 0 };
    goal = items().some((x) => x.key === key) ? null : key;
    if (goal) setTimeout(() => { if (goal === key) { goal = null; paint(); } }, 1500);
    paint({ scroll: true });
    if (visual) respan();
  }

  function lookAt(next) {
    looking = next;
    look(next);
    words();
  }

  // ---- selecting, with the views' own selection ----------------------------

  const selection = () => tree.selectedIds().length + marks.selectedIds().length + pmarks.selectedIds().length;
  function deselect() {
    anchor = null;
    visual = false;
    base = [];
    for (const each of [tree, marks, pmarks]) each.clearSelection();
  }
  function beginSpan(from) {
    const row = items().find((x) => x.key === from);
    if (!row?.id) return;
    anchor = from;
    base = holder(row.group).selectedIds();
  }
  function respan() {
    const list = items();
    const a = list.findIndex((x) => x.key === anchor);
    const b = list.findIndex((x) => x.key === cursor.key);
    if (a < 0 || b < 0 || list[a].group !== list[b].group) return;
    const ids = list.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => x.id && x.group === list[a].group).map((x) => x.id);
    holder(list[a].group).selectSpan([...new Set([...base, ...ids])]);
  }
  // Moving without Shift lets go of what Shift was selecting (not of what v or V chose).
  function endShiftSpan() {
    if (visual || anchor == null) return;
    const row = items().find((x) => x.key === anchor);
    if (row) holder(row.group).selectSpan(base);
    anchor = null;
  }

  // ---- doing things --------------------------------------------------------

  const open = async (id) => {
    await run("switcher:open", { id, windowId: getWindowId() });
    onClose();
  };

  async function activate(item) {
    if (item.type === "head" || item.type === "markFolder") return item.el.click(); // folds or unfolds
    if (item.type === "tab") return open(item.id);
    if (item.type === "mark") {
      if (marks.isOpen()) item.el.click();
      else {
        // from a panel you are only looking at, go there first: its bookmarks open in it
        if (looking) await run("panel:switch", { windowId: getWindowId(), panelId: looking.panelId });
        await run("bookmarks:open", { id: item.id, windowId: getWindowId(), mode: "tab", here: true });
      }
      return onClose();
    }
    item.el.click(); // a folder is gone into, a note opens
    onClose();
  }

  // The right-click menu of the row, or of the selection if there is one.
  function actions(item) {
    const chosen = item.group === "tree" ? tree.selectedIds() : holder(item.group).selectedIds();
    const target = chosen.length && !chosen.includes(item.id) ? items().find((x) => x.group === item.group && chosen.includes(x.id)) ?? item : item;
    const box = target.el.getBoundingClientRect();
    awaiting = [];
    const mine = awaiting;
    setTimeout(() => { if (awaiting === mine) awaiting = null; }, 1500);
    target.el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 28, clientY: box.bottom - 4 }));
  }

  function choose(button) {
    // Closing or unloading the tab you are on moves you to another: the cursor is not to leave for that.
    if (/^(Close|Unload|Delete)/.test(button.textContent)) run("switcher:hold", { windowId: getWindowId() });
    button.click();
  }

  function up() {
    const from = view().folderId;
    if (!from) return;
    const parent = node(node(from)?.parentId);
    cursor = { key: `row:${from}`, at: 0 };
    lookAt({ panelId: view().panelId, folderId: parent?.type === "folder" ? parent.id : null });
  }

  function into(item) {
    if (item.type === "folder") {
      const folder = node(item.id);
      cursor = { key: null, at: 0 };
      lookAt({ panelId: folder.panelId, folderId: item.id });
      return paint({ scroll: true });
    }
    if (item.expanded === false) return item.el.click();
    return undefined;
  }

  function panel(by) {
    if (marks.isOpen()) marks.hide();
    find.clear();
    deselect();
    const state = getState();
    const ids = state.panels.map((p) => p.id);
    const next = ids[(ids.indexOf(view().panelId) + by + ids.length) % ids.length];
    lookAt(null);
    cursor = { key: null, at: 0 };
    if (view().panelId !== next) lookAt({ panelId: next, folderId: null });
    else paint({ scroll: true });
  }

  function fold(item, to, all) {
    if (item.type === "head" || item.type === "markFolder") return item.el.click();
    return run("tree:toggle", { id: item.id, value: to, deep: all });
  }

  function close() {
    const ids = tree.selectedIds().filter((id) => node(id)?.type === "tab");
    if (ids.length) {
      deselect();
      return run("switcher:kill", { ids, windowId: getWindowId() });
    }
    const item = items().find((x) => x.key === cursor.key);
    // x closes tabs; it never deletes a bookmark, a folder or a note
    return selection() || item?.type !== "tab" ? undefined : run("switcher:kill", { id: item.id, windowId: getWindowId() });
  }

  // Esc takes one step back: out of the search, the selection, the looking around, and only then away.
  function back() {
    if (find.lit()) find.clear();
    else if (visual || selection()) deselect();
    else if (looking) {
      cursor = { key: null, at: 0 };
      lookAt(null);
    } else return onClose();
    return paint({ scroll: true });
  }

  function perform(action, item) {
    switch (action.do) {
      case "activate": return activate(item);
      case "fold": return fold(item, true, false);
      case "unfold": return fold(item, false, false);
      case "toggle": return fold(item, !!item.expanded, false);
      case "foldAll": return fold(item, true, true);
      case "unfoldAll": return fold(item, false, true);
      case "toggleAll": return fold(item, !!item.expanded, true);
      case "foldEvery": return run("tree:collapseAll", { panelId: view().panelId });
      case "unfoldEvery": return run("tree:expandAll", { panelId: view().panelId });
      case "center": return item.el.scrollIntoView({ block: "center" });
      case "up":
      case "context": return up();
      case "zoom": return into(item);
      case "panel": return panel(action.by);
      case "extend": return respan();
      case "mark":
        if (!item.id) return undefined;
        anchor = null;
        visual = false;
        return holder(item.group).toggleSelect(item.id);
      case "visual":
        if (!item.id) return undefined;
        if (visual) {
          visual = false;
          anchor = null;
          return undefined;
        }
        visual = true;
        beginSpan(item.key);
        return respan();
      case "menu": return actions(item);
      case "kill": return close();
      case "filter":
        find.clear();
        searched = !filtering();
        setFilter("");
        cursor = { key: null, at: 0 };
        return paint({ scroll: true });
      case "unfilter": return unfilter();
      case "find": return find.start();
      case "search": return web.start();
      case "next": {
        if (action.ask && !find.lit()) return find.start(); // Ctrl+S begins a search, as in Emacs
        return find.next(action.by);
      }
      case "hints": return run("settings:set", { module: "switcher", key: "hints", value: !hints() });
      case "digit": return byNumber(action.digit);
      case "close": return back();
      default: return onClose();
    }
  }

  function key(name, mods = {}, { typed = false, repeat = false } = {}) {
    if (!showing) return false;
    if (!placed) {
      early.push(() => key(name, mods, { typed: false, repeat }));
      return true;
    }
    if (dialogEl()) {
      dialogKey(name, mods);
      return true;
    }
    if (menuEl()) {
      const button = menuKey(name, mods, () => menu.hide());
      if (button && !repeat) choose(button);
      words();
      return true;
    }
    if (awaiting) {
      if (name === "Escape") awaiting = null;
      else awaiting.push(() => key(name, mods, { typed: false, repeat }));
      return true;
    }
    if (web.typing()) {
      const taken = web.key(name, mods);
      words();
      return taken;
    }
    if (find.typing()) {
      if (mods.alt || mods.meta) return false;
      const taken = find.key(name, mods);
      paint();
      return taken || !mods.ctrl;
    }
    paint();
    const list = items();
    const at = list.findIndex((x) => x.key === cursor.key);
    const res = press(list, at, name, { ...mods, pending, filtering: filtering(), empty: !filterText() });
    pending = res.pending;
    if (!res.used) {
      // Passed on from a web page: there is no box to type into, so the letters are put there here.
      if (typed || !filtering() || mods.ctrl || mods.alt || mods.meta) return false;
      if (name !== "Backspace" && [...name].length !== 1) return false;
      setFilter(name === "Backspace" ? [...filterText()].slice(0, -1).join("") : filterText() + name);
      cursor = { key: null, at: 0 };
      paint({ scroll: true });
      return true;
    }
    const extending = res.action?.do === "extend";
    if (extending && anchor == null) beginSpan(cursor.key);
    if (res.at >= 0 && res.at !== at) {
      if (!extending && !res.action) endShiftSpan();
      moveTo(list[res.at].key);
    }
    if (res.action && !(repeat && !REPEATS.has(res.action.do))) Promise.resolve(perform(res.action, list[res.at] ?? list[at])).catch((err) => toast(err.message));
    words();
    return true;
  }

  // The walk keys: from tab to tab, past folders and bookmarks (and, if asked, past what is not loaded).
  function step(dir, from = "command") {
    if (!showing) return;
    const now = Date.now();
    if (stepped.dir === dir && stepped.from !== from && now - stepped.at < 120) return; // one press, reported both ways
    stepped = { from, dir, at: now };
    if (!placed) return void early.push(() => step(dir, `${from} again`));
    if (menuEl()) return void markMenu(dir);
    const list = items();
    const at = list.findIndex((x) => x.key === cursor.key);
    const skip = getState()?.settings?.walk?.skipUnloaded !== false;
    for (let k = 1; k <= list.length; k++) {
      const x = list[(((at + dir * k) % list.length) + list.length) % list.length];
      const n = x.group === "tree" ? node(x.id) : null;
      if (n?.type !== "tab" || (skip && (n.tabId == null || n.discarded))) continue;
      endShiftSpan();
      return moveTo(x.key);
    }
  }

  return {
    open() {
      showing = true;
      placed = false;
      cursor = { key: null, at: 0 };
      goal = null;
      pending = "";
      early = [];
      awaiting = null;
      anchor = null;
      visual = false;
      note.hidden = true;
      bar.hidden = false;
      document.body.classList.add("kb-mode");
      watcher.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-expanded"] });
      paint({ scroll: true });
      return Promise.resolve();
    },
    close() {
      if (!showing) return;
      showing = false;
      watcher.disconnect();
      web.stop();
      find.clear();
      find.paint([]);
      deselect();
      menu.hide();
      if (searched) unfilter();
      if (looking) lookAt(null);
      early = [];
      awaiting = null;
      bar.hidden = true;
      document.body.classList.remove("kb-mode");
      for (const el of document.querySelectorAll(".kb-cursor")) el.classList.remove("kb-cursor");
    },
    isOpen: () => showing,
    update: () => paint(),
    key,
    step,
    say(text) {
      setText(note, text);
      setHidden(note, !text);
      words();
    },
    // Keys that belong to a field being typed in (a note, a dialog's box).
    passes: (e) => e.target?.closest?.("input, textarea, select, [contenteditable=true]") != null && !e.target.closest("#searchbar, .marks-search"),
  };
}
