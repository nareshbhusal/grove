// "/" under the keyboard cursor, as in vim: go to the next row with the text in its title or address. The matches
// stay lit until Esc; n and N go round them. Folded branches are searched too: the one a match is in is opened to
// show it, and closed again if you back out of typing.
//
//   createFind({ getState, getView, rows, current, goTo, filtering })
//     rows()      the rows on screen, as the cursor describes them: { key, id, el, group, type }
//     current()   the key the cursor is on          goTo(key)  put it there (the row may not be drawn yet)

import { run } from "./client.js";
import { childrenOf } from "../../lib/tree.js";
import { fold, haystack } from "../../lib/search.js";
import { findKey, findFrom } from "../../lib/cursor.js";
import { createHistory } from "../../lib/history.js";

const NAME = "kb-find";

export function createFind({ getState, getView, rows, current, goTo, filtering }) {
  let typing = false;
  let lit = false;
  let text = "";
  const history = createHistory("grove:find-history");
  history.load();
  let origin = null;
  const opened = new Set(); // branches opened while typing, to close again on Esc
  const want = new Map(); // nodeId -> folded as last asked for (the state takes a moment to say so)

  const nodes = () => getState()?.nodes ?? {};
  const textOf = (row) => (row.group === "tree" ? haystack(nodes()[row.id] ?? {}) : fold(row.el.title || row.el.textContent).s);
  const hit = (hay) => {
    const q = fold(text).s;
    return !!q && hay.includes(q);
  };

  // Everything that can be found, top to bottom: the bookmarks on show, then every tab, folder and note of the view.
  function entries() {
    const shown = rows().filter((r) => r.type !== "head");
    const view = getView();
    const out = shown.filter((r) => r.group !== "tree" || filtering()).map((r) => ({ key: r.key, id: r.id, hay: textOf(r) }));
    if (filtering() || shown.some((r) => r.group === "marks")) return out;
    const all = nodes();
    const walk = (parentId, panelId) => {
      for (const n of childrenOf(all, parentId, panelId)) {
        if (!n.pinned) out.push({ key: `row:${n.id}`, id: n.id, hay: haystack(n) });
        walk(n.id, n.panelId);
      }
    };
    walk(view.folderId ?? null, view.folderId ? all[view.folderId]?.panelId : view.panelId);
    return out;
  }

  function folding(id, value) {
    want.set(id, value);
    run("tree:toggle", { id, value });
  }

  // Open what hides this row; while typing, close again what was opened for an earlier match.
  function reveal(entry) {
    const all = nodes();
    const chain = [];
    if (entry.key.startsWith("row:")) for (let p = all[entry.id]?.parentId; p && p !== getView().folderId; p = all[p]?.parentId) chain.push(p);
    for (const id of chain) {
      if (!(want.has(id) ? want.get(id) : all[id]?.collapsed)) continue;
      if (typing) opened.add(id);
      folding(id, false);
    }
    if (typing) for (const id of [...opened]) if (!chain.includes(id)) { opened.delete(id); folding(id, true); }
  }

  function seek(from, dir, inclusive) {
    const list = entries();
    const at = list.findIndex((x) => x.key === from);
    const i = findFrom(list.map((x) => hit(x.hay)), at, dir, inclusive);
    if (i < 0) return false;
    reveal(list[i]);
    goTo(list[i].key);
    return true;
  }

  function stop() {
    typing = false;
    opened.clear();
    want.clear();
  }

  function cancel() {
    for (const id of opened) folding(id, true);
    stop();
    lit = false;
    text = "";
    if (origin) goTo(origin);
  }

  function type(next) {
    text = next;
    if (!seek(origin, 1, true)) {
      for (const id of opened) folding(id, true);
      opened.clear();
      if (origin) goTo(origin);
    }
  }

  function next(dir) {
    if (!text) text = history.last();
    if (!text) return false;
    lit = true;
    want.clear();
    return seek(current(), dir, false);
  }

  return {
    typing: () => typing,
    lit: () => lit,
    start() {
      stop();
      typing = true;
      lit = true;
      text = "";
      origin = current();
      history.rewind();
      history.load();
    },
    // A key while the text is being typed. -> true if it was taken
    key(name, mods) {
      const res = findKey(text, name, mods);
      if (!res.used) return false;
      if (res.do === "cancel") cancel();
      else if (res.do === "confirm") {
        const fresh = !text;
        if (fresh) text = history.last();
        if (!text) return cancel(), true;
        history.add(text);
        if (fresh) seek(origin, 1, false);
        stop();
      } else if (res.do === "next" || res.do === "prev") {
        if (!text) text = history.last();
        seek(current(), res.do === "next" ? 1 : -1, false);
      } else if (res.do === "older" || res.do === "newer") {
        const recalled = history.go(res.do === "older" ? -1 : 1);
        if (recalled !== text) type(recalled);
      } else if (res.text !== text) {
        history.rewind(res.text);
        type(res.text);
      }
      return true;
    },
    next,
    clear() {
      if (typing) return cancel();
      lit = false;
      text = "";
    },
    // For the line under the list: what is searched for, and which match this is.
    status() {
      const found = text ? entries().filter((x) => hit(x.hay)) : [];
      return { text, typing, count: found.length, at: found.findIndex((x) => x.key === current()) + 1 };
    },
    // Light the matching rows and the matching letters. The rows are not changed, so nothing is drawn again.
    paint(list) {
      for (const el of document.querySelectorAll(".kb-match")) el.classList.remove("kb-match");
      globalThis.CSS?.highlights?.delete(NAME);
      if (!lit || !text) return;
      const q = fold(text).s;
      const ranges = [];
      for (const row of list) {
        if (row.type === "head" || !hit(textOf(row))) continue;
        row.el.classList.add("kb-match");
        const title = row.el.querySelector(".title");
        if (!title) continue;
        const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const { s, map } = fold(node.data);
          for (let at = s.indexOf(q); at >= 0; at = s.indexOf(q, at + q.length)) {
            const range = document.createRange();
            range.setStart(node, map[at]);
            range.setEnd(node, Math.min(node.data.length, Math.max(map[at] + 1, map[at + q.length - 1] + 1)));
            ranges.push(range);
          }
        }
      }
      if (ranges.length && globalThis.Highlight) globalThis.CSS?.highlights?.set(NAME, new Highlight(...ranges));
    },
  };
}
