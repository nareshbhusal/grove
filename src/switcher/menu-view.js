// The tree menu as something you can put anywhere: the toolbar drop-down (switcher.js) and the sidebar both use it.
// It draws what lib/switcher.js says and passes keys and clicks to it. Nothing switches until you choose a row.
//
//   createTreeMenu({ root, windowId, getState, onClose }) -> { open, close, isOpen, update, key, step, say }
//
//   key(key, mods, typed)  a key press. typed: the box types it itself (a real key in this page); otherwise it was
//                          passed on from a web page, and the filter text is built here. -> true if the menu took it
//   step(dir, from)        the walk keys (Alt+Up / Down). from: "command" (the shortcut) or "key" (pressed in this page);
//                          Firefox may report one press both ways, and it must count once

import { h, run, cmd, toast } from "../sidebar/ui/client.js";
import { favicon } from "../sidebar/ui/favicon.js";
import { icon, twistyIcon } from "../sidebar/ui/icons.js";
import { highlight, parseQuery } from "../lib/search.js";
import * as S from "../lib/switcher.js";

const COLORS = {
  blue: "#37adff", turquoise: "#00c79a", green: "#51cd00", yellow: "#ffcb00",
  orange: "#ff9f00", red: "#ff613d", pink: "#ff4bda", purple: "#af51f5", toolbar: "#808080",
};

const HINT = "j k move · Tab fold · { } branch · gt gs panel · Space open · / filter · x close · Esc · ? hide this";
const FILTER_HINT = "↑ ↓ move · Enter open · Esc or Backspace on empty: back";

export function createTreeMenu({ root, windowId, getState, onClose }) {
  const panelsEl = h("nav", { class: "tm-panels", role: "tablist", "aria-label": "Panels" });
  const where = h("div", { class: "tm-where", hidden: true });
  const filter = h("input", { class: "tm-filter", type: "text", spellcheck: "false", autocomplete: "off", "aria-label": "Filter", placeholder: "Filter all panels", hidden: true });
  const list = h("div", { class: "tm-list", role: "tree", tabindex: "0", "aria-label": "Tabs" });
  const note = h("div", { class: "tm-note", hidden: true });
  const hint = h("footer", { class: "tm-hint" });
  root.classList.add("treemenu");
  root.replaceChildren(panelsEl, where, filter, list, note, hint);

  const containers = new Map();
  browser.contextualIdentities?.query({}).then((all) => { for (const c of all) containers.set(c.cookieStoreId, c.colorCode ?? COLORS[c.color]); draw(); }, () => {});

  let showing = false;
  let view = null;
  let ui = null;
  let turn = 0;
  let early = []; // keys and steps that arrived before the rows did
  let stepped = { from: null, dir: 0, at: 0 };

  async function read() {
    const mine = ++turn;
    const state = getState();
    if (!showing || !state) return;
    const tabs = await browser.tabs.query({ windowId });
    if (mine !== turn || !showing) return; // a newer state has arrived meanwhile
    const byTab = new Map(Object.values(state.nodes).filter((n) => n.tabId != null).map((n) => [n.tabId, n.id]));
    const here = state.views[windowId] ?? { panelId: state.panels[0]?.id ?? null, folderId: null };
    view = {
      nodes: state.nodes,
      panels: state.panels,
      panelId: here.panelId,
      folderId: here.folderId,
      activeId: state.activeNodes[windowId] ?? null,
      pinned: tabs.filter((t) => t.pinned).sort((a, b) => a.index - b.index).map((t) => byTab.get(t.id)).filter(Boolean),
      digits: S.digitsFor(tabs, (id) => byTab.get(id)),
    };
    const first = !ui;
    ui = first ? S.open(view) : S.settle(view, ui);
    draw();
    if (first) {
      focus();
      for (const redo of early.splice(0)) redo();
    }
  }

  // Firefox hands a popup the keyboard a moment after it opens, so ask again shortly.
  function focus() {
    const target = () => (ui?.filtering ? filter : list);
    target().focus();
    setTimeout(() => showing && target().focus(), 60);
  }

  function title(node, terms) {
    const text = node.type === "folder" ? node.name || "Folder" : node.customTitle || node.title || node.url || "New tab";
    const el = h("span", { class: "title" });
    if (terms.length) for (const part of highlight(text, terms)) el.append(part.hit ? h("mark", {}, part.text) : part.text);
    else el.textContent = text;
    return el;
  }

  function row(r, terms) {
    const { node } = r;
    const folder = node.type === "folder";
    const twisty = h("span", { class: `twisty${r.hasKids && !r.folded ? " open" : ""}` });
    if (r.hasKids) {
      twisty.append(twistyIcon());
      twisty.addEventListener("click", (e) => { e.stopPropagation(); ui = S.toggle(view, ui, r.id); draw(); });
    }
    const color = folder ? null : containers.get(node.cookieStoreId);
    const digit = view.digits.get(r.id);
    const classes = ["row", folder && "is-folder", r.id === view.activeId && "active", r.id === ui.cursor && "cursor",
      !folder && node.tabId == null && "ghost", !folder && node.tabId != null && node.discarded && "unloaded"];
    return h("div", {
      class: classes.filter(Boolean).join(" "),
      role: "treeitem",
      "aria-selected": r.id === ui.cursor ? "true" : "false",
      title: folder ? "" : node.url ?? "",
      dataset: { id: r.id },
      style: { paddingLeft: `${4 + r.depth * 16}px` },
      onclick: () => act(S.choose(r)),
    },
      twisty,
      folder ? icon("folder", { cls: "folder-icon" }) : favicon(node),
      title(node, terms),
      r.where ? h("span", { class: "where" }, r.where) : null,
      node.audible && !node.muted ? h("span", { class: "sound" }, icon("speaker", { size: 12 })) : null,
      color && node.cookieStoreId !== "firefox-default" ? h("span", { class: "box", style: { background: color } }) : null,
      h("kbd", { class: digit ? "" : "none", title: digit ? `Alt+${digit}` : "" }, digit ?? "0"),
    );
  }

  function draw() {
    if (!showing || !view || !ui) return;
    panelsEl.replaceChildren(...view.panels.map((p) =>
      h("button", { role: "tab", tabindex: "-1", "aria-selected": p.id === ui.panelId ? "true" : "false", style: { "--panel-color": p.color }, onclick: () => { ui = S.showPanel(view, ui, p.id); draw(); focus(); } },
        h("span", { class: "dot" }), p.name)));

    const top = ui.rootId ? view.nodes[ui.rootId] : null;
    where.hidden = !top || !!ui.query;
    if (top) where.textContent = `In folder “${top.name || "Folder"}”. Backspace shows what is around it.`;

    filter.hidden = !ui.filtering;
    if (filter.value !== ui.query) filter.value = ui.query;

    const terms = parseQuery(ui.query);
    const rows = S.rowsOf(view, ui);
    const out = [];
    rows.forEach((r, i) => {
      if (r.section === "pinned" && i === 0) out.push(h("div", { class: "head" }, "Pinned"));
      if (r.section === "tree" && rows[i - 1]?.section === "pinned") out.push(h("div", { class: "rule" }));
      out.push(row(r, terms));
    });
    if (!rows.length) out.push(h("div", { class: "empty" }, terms.length ? "Nothing matches." : "No tabs here."));
    const scroll = list.scrollTop;
    list.replaceChildren(...out);
    list.scrollTop = scroll;
    list.querySelector(".row.cursor")?.scrollIntoView({ block: "nearest" });
    // Keep a drop-down from shrinking under the pointer while filtering.
    if (!list.style.minHeight && list.offsetHeight) list.style.minHeight = `${list.offsetHeight}px`;

    hint.textContent = ui.filtering ? FILTER_HINT : HINT;
    hint.hidden = !hints();
  }
  function hints() {
    return getState()?.settings?.switcher?.hints !== false;
  }

  async function act(effect) {
    if (!effect) return;
    try {
      if (effect.type === "close") return onClose();
      if (effect.type === "hints") return await run("settings:set", { module: "switcher", key: "hints", value: !hints() });
      if (effect.type === "kill") return await run("switcher:kill", { id: effect.id, windowId });
      if (effect.type === "enter") await cmd("folder:enter", { id: effect.id, windowId });
      else await cmd("switcher:open", { id: effect.id, windowId });
      onClose();
    } catch (err) {
      toast(err.message);
    }
  }

  function key(name, mods = {}, { typed = false, repeat = false } = {}) {
    if (!showing) return false;
    if (!view || !ui) {
      early.push(() => key(name, mods, { typed: false, repeat }));
      return true;
    }
    const res = S.press(view, ui, name, mods);
    if (!res.used) {
      // Passed on from a web page: there is no box to type into, so the letters are put there here.
      if (typed || !ui.filtering || mods.ctrl || mods.alt || mods.meta) return false;
      if (name !== "Backspace" && [...name].length !== 1) return false;
      setQuery(name === "Backspace" ? [...ui.query].slice(0, -1).join("") : ui.query + name);
      return true;
    }
    const was = ui.filtering;
    ui = res.ui;
    draw();
    if (ui.filtering !== was) focus();
    if (!repeat || !res.effect) act(res.effect);
    return true;
  }

  function move(dir) {
    if (!view || !ui) {
      early.push(() => move(dir));
      return;
    }
    ui = S.step(view, ui, dir, getState()?.settings?.walk?.skipUnloaded !== false);
    draw();
  }
  function step(dir, from = "command") {
    if (!showing) return;
    const now = Date.now();
    if (stepped.dir === dir && stepped.from !== from && now - stepped.at < 120) return;
    stepped = { from, dir, at: now };
    move(dir);
  }

  function setQuery(query) {
    ui = S.settle(view, { ...ui, query, cursor: null, at: 0 });
    draw();
  }
  filter.addEventListener("input", () => view && ui && setQuery(filter.value));

  return {
    open() {
      showing = true;
      view = ui = null;
      early = [];
      note.hidden = true;
      root.hidden = false;
      list.replaceChildren();
      hint.textContent = HINT;
      hint.hidden = !hints();
      return read();
    },
    close() {
      showing = false;
      view = ui = null;
      early = [];
      root.hidden = true;
      list.style.minHeight = "";
    },
    isOpen: () => showing,
    update: () => read().catch((e) => toast(e.message)),
    key,
    step,
    say(text) {
      note.textContent = text;
      note.hidden = !text;
    },
  };
}
