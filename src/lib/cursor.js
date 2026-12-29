// The keyboard cursor over the sidebar as it is (sidebar/ui/sidebar-cursor.js): what each key means, given the
// rows on screen. Pure, so it can be tested.
//
//   items  the rows, top to bottom: { key, group, level, expanded: true | false | null, type }
//          group: rows only nest within one ("own": the panel's bookmarks, "tree", "marks": the bookmark view)
//   at     which one the cursor is on (-1: none)
//   press(items, at, key, { ctrl, shift, alt, meta, pending, filtering, empty }) -> { at, action, pending, used }
//          at: where the cursor goes; an action applies to the row there
//          action: null | { do }  with do one of
//            activate, fold, unfold, toggle, foldAll, unfoldAll, toggleAll, foldEvery, unfoldEvery, center
//            context (look further out), zoom (look into this folder), up
//            extend (the selection, to here), mark (this row in or out of it), visual
//            menu (the right-click menu), kill, filter, unfilter, find, next { by, ask }, hints, search (the web)
//            panel { by }, digit { digit }, close (Esc: one step back), quit
//   findKey(text, key, mods) -> { text, do, used }   a key while "/" is being typed
//          (do: confirm, cancel, next, prev (match), older, newer (earlier searches))
//   findFrom(hits, from, dir, inclusive) -> the next true in `hits` from `from`, wrapping; -1 if none
//   menuMatch(label, query)    how well a right-click menu item answers to what you type (0: not at all)
//
// The keys follow vim, with the usual Emacs ones beside them. `m` and `'` are left free on purpose (marks).

import { fold } from "./search.js";

const PAGE = 10;

const isBranch = (x) => x.expanded != null || x.type === "folder" || x.type === "markFolder" || x.type === "head";

export function press(items, at, key, { ctrl = false, shift = false, alt = false, meta = false, pending = "", filtering = false, empty = true } = {}) {
  const no = { at, action: null, pending, used: false };
  if (alt || meta) return no;
  const n = items.length;
  const item = items[at] ?? null;
  const done = (action = null, to = at) => ({ at: to, action, pending: "", used: true });
  const go = (i) => done(null, n ? i : -1);
  const clamp = (i) => Math.max(0, Math.min(n - 1, i));
  const by = (d, wrap) => go(wrap ? (((at + d) % n) + n) % n : clamp(at + d));
  const act = (name, more) => done({ do: name, ...more });
  // Selecting never wraps, and stays within its own list (tabs and bookmarks are not selected together).
  const extend = (d) => {
    const to = clamp(at + d);
    return done({ do: "extend" }, item && items[to].group === item.group ? to : at);
  };
  const parentAt = () => {
    for (let i = at - 1; item && i >= 0 && items[i].group === item.group; i--) if (items[i].level < item.level) return i;
    return -1;
  };

  const ctrlMove = ctrl && { j: 1, n: 1, k: -1, p: -1 }[key];
  if (ctrlMove) return by(ctrlMove, true);
  if (ctrl) {
    if (key === "d") return by(PAGE, false);
    if (key === "u") return by(-PAGE, false);
    if (key === "s") return act("next", { by: 1, ask: true });
    if (key === "r") return act("next", { by: -1, ask: true });
    if (key === "[" || key === "g") return act(filtering ? "unfilter" : "close");
    return no;
  }
  if (shift && (key === "ArrowDown" || key === "ArrowUp")) return extend(key === "ArrowDown" ? 1 : -1);
  if (key === "ArrowDown") return by(1, true);
  if (key === "ArrowUp") return by(-1, true);
  if (key === "PageDown") return by(PAGE, false);
  if (key === "PageUp") return by(-PAGE, false);
  if (key === "Enter") return item ? act("activate") : done();
  if (key === "ContextMenu" || (shift && key === "F10")) return item ? act("menu") : done();
  // Always taken, so that it never moves the keyboard elsewhere.
  if (key === "Tab") return item?.expanded == null ? done() : act(`${item.expanded ? "fold" : "unfold"}${shift ? "All" : ""}`);

  if (filtering) {
    if (key === "Escape" || (key === "Backspace" && empty)) return act("unfilter");
    return no; // typed into the box
  }

  if (key === "Shift") return pending ? { ...no, used: true } : no; // on the way to gT, zM, ...
  if (pending === "g") {
    if (key === "g") return go(0);
    if (key === "t") return act("panel", { by: 1 });
    if (key === "s" || key === "T") return act("panel", { by: -1 });
  }
  if (pending === "z") {
    if (key === "a" || key === "A") return item?.expanded == null ? done() : act(key === "a" ? "toggle" : "toggleAll");
    if (key === "o" || key === "O") return item?.expanded == null ? done() : act(key === "o" ? "unfold" : "unfoldAll");
    if (key === "c" || key === "C") {
      // on something with nothing under it, close what it is inside, as vim does
      const to = item?.expanded ? at : parentAt();
      return to < 0 ? done() : done({ do: key === "c" ? "fold" : "foldAll" }, to);
    }
    if (key === "M") return act("foldEvery");
    if (key === "R") return act("unfoldEvery");
    if (key === "z") return act("center");
  }
  if (key === "g" || key === "z") return { at, action: null, pending: key, used: true };

  // The next or previous row that has, or can have, something under it; else the end of the list.
  const jump = (d) => {
    for (let i = at + d; i >= 0 && i < n; i += d) if (isBranch(items[i])) return go(i);
    return go(d > 0 ? n - 1 : 0);
  };

  switch (key) {
    case "j": return by(1, true);
    case "k": return by(-1, true);
    case "J": return extend(1);
    case "K": return extend(-1);
    case "d": return by(PAGE, false);
    case "u": return by(-PAGE, false);
    case "Home": return go(0);
    case "End":
    case "G": return go(Math.max(0, n - 1));
    case "{": return jump(-1);
    case "}": return jump(1);
    case "l":
    case "ArrowRight":
      if (item?.expanded === false) return act("unfold");
      return item?.expanded ? by(1, false) : done();
    case "h":
    case "ArrowLeft": {
      if (item?.expanded) return act("fold");
      const to = parentAt();
      return to >= 0 ? go(to) : act("up");
    }
    case "H": return act("context");
    case "L": return item ? act("zoom") : done();
    case "Backspace": return act("up");
    case " ":
    case "o": return item ? act("activate") : done();
    case "a": return item ? act("menu") : done();
    case "s": return act("search"); // the web
    case "v": return item ? act("mark") : done();
    case "V": return item ? act("visual") : done();
    case "x":
    case "Delete": return act("kill");
    case "/": return act("find");
    case "n": return act("next", { by: 1 });
    case "N": return act("next", { by: -1 });
    case "f": return act("filter");
    case "?": return act("hints");
    case "[": return act("panel", { by: -1 });
    case "]": return act("panel", { by: 1 });
    case "q": return act("quit");
    case "Escape": return act("close");
    default: return /^[1-9]$/.test(key) ? act("digit", { digit: key }) : no;
  }
}

// How well a menu item answers to what has been typed, whatever the case or accents: 2 if every word typed begins
// a word of it, 1 if every word is somewhere in it, 0 if not. Only the best kind found is listed, so "ren" is
// Rename and not "children".
export function menuMatch(label, query) {
  const hay = fold(label).s;
  const words = fold(query).s.split(/\s+/).filter(Boolean);
  const begins = (word) => {
    for (let at = hay.indexOf(word); at >= 0; at = hay.indexOf(word, at + 1)) if (!/[\p{L}\p{N}]/u.test(hay[at - 1] ?? "")) return true;
    return false;
  };
  if (words.every(begins)) return 2;
  return words.every((word) => hay.includes(word)) ? 1 : 0;
}

// A key while the text after "/" is being typed.
export function findKey(text, key, { ctrl = false, alt = false, meta = false } = {}) {
  const res = (next = text, what = null) => ({ text: next, do: what, used: true });
  const no = { text, do: null, used: false };
  if (alt || meta) return no;
  const rub = () => (text ? res([...text].slice(0, -1).join("")) : res("", "cancel"));
  if (ctrl) {
    if (key === "s" || key === "j") return res(text, "next");
    if (key === "r" || key === "k") return res(text, "prev");
    if (key === "p") return res(text, "older");
    if (key === "n") return res(text, "newer");
    if (key === "g" || key === "[") return res(text, "cancel");
    if (key === "u") return res("");
    if (key === "h") return rub();
    return no;
  }
  if (key === "Enter") return res(text, "confirm");
  if (key === "Escape") return res(text, "cancel");
  if (key === "ArrowUp") return res(text, "older");
  if (key === "ArrowDown") return res(text, "newer");
  if (key === "Backspace") return rub();
  if (key === "Tab") return res();
  return [...key].length === 1 ? res(text + key) : no;
}

export function findFrom(hits, from, dir = 1, inclusive = false) {
  const n = hits.length;
  if (!n) return -1;
  const start = from < 0 ? (dir > 0 ? 0 : n - 1) : from + (inclusive ? 0 : dir);
  for (let k = 0; k < n; k++) {
    const i = (((start + dir * k) % n) + n) % n;
    if (hits[i]) return i;
  }
  return -1;
}
