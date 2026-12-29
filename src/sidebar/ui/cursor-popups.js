// The right-click menu and the small dialogs, worked from the keyboard cursor. The keyboard may still be on the web
// page (its keys are passed on), so nothing here relies on focus: buttons are clicked and text is put in the field.
// j and k move in the menu; "/" starts narrowing it by typing, as M-x does in Emacs: the first item left is then
// the one highlighted.

import { h } from "./client.js";
import { menuMatch } from "../../lib/cursor.js";

export const menuEl = () => document.querySelector("#menu:not([hidden])");
export const dialogEl = () => document.querySelector(".overlay");

const MARK = "kb-menu-cursor";
const shown = (menu) => [...menu.querySelectorAll("button")].filter((b) => !b.hidden);
const setHidden = (el, hidden) => { if (el.hidden !== hidden) el.hidden = hidden; };
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

const LINE = ":scope > .kb-menu-query";
export const menuFiltering = () => !!menuEl()?.querySelector(LINE);

// The line at the top of the menu that shows what is typed, there once "/" starts filtering. It holds the text
// too, so a new menu (a submenu) starts unfiltered.
function queryLine(menu) {
  let line = menu.querySelector(LINE);
  if (line) return line;
  line = h("div", { class: "kb-menu-query", dataset: { q: "" } });
  menu.prepend(line);
  // the line makes the menu taller than it was when it was placed
  const box = menu.getBoundingClientRect();
  if (box.bottom > window.innerHeight - 4) menu.style.top = `${Math.max(4, window.innerHeight - box.height - 4)}px`;
  return line;
}

const unmark = (menu) => { for (const b of menu.querySelectorAll("button")) b.classList.remove(MARK); };

function narrow(menu, query) {
  const line = queryLine(menu);
  line.dataset.q = query;
  const ranked = [...menu.querySelectorAll("button")].map((b) => [b, menuMatch(b.textContent || b.title, query)]);
  const best = Math.max(1, ...ranked.map(([, rank]) => rank));
  for (const [b, rank] of ranked) setHidden(b, rank < best);
  unmark(menu);
  for (const group of menu.querySelectorAll(".swatches")) setHidden(group, !group.querySelector("button:not([hidden])"));
  for (const rule of menu.querySelectorAll("hr")) setHidden(rule, !!query);
  setText(line, `/${query}▏${shown(menu).length ? "" : "   no match"}`);
  markMenu(0);
}

// Back from filtering: everything again, and j and k move.
function unfiltered(menu) {
  menu.querySelector(LINE)?.remove();
  for (const el of menu.querySelectorAll("button, hr, .swatches")) setHidden(el, false);
  unmark(menu);
  markMenu(0);
}

// Highlight an item of the open menu: `by` steps from the one highlighted (0: see that there is one).
export function markMenu(by = 0) {
  const menu = menuEl();
  if (!menu) return;
  const buttons = shown(menu);
  const n = buttons.length;
  if (!n) return;
  const at = buttons.findIndex((b) => b.classList.contains(MARK));
  const to = at < 0 ? 0 : (((at + by) % n) + n) % n;
  if (to === at) return;
  buttons[at]?.classList.remove(MARK);
  buttons[to].classList.add(MARK);
  buttons[to].scrollIntoView({ block: "nearest" });
}

function markEnd(menu, last) {
  unmark(menu);
  (last ? shown(menu).at(-1) : shown(menu)[0])?.classList.add(MARK);
}

// -> the button chosen, if the key chose one (the caller clicks it)
export function menuKey(name, { ctrl = false, shift = false, alt = false, meta = false } = {}, hide) {
  const menu = menuEl();
  if (alt || meta) return null;
  markMenu(0);
  const query = menu.querySelector(LINE)?.dataset.q; // undefined: not filtering
  const filtering = query !== undefined;
  const chosen = () => menu.querySelector(`button.${MARK}:not([hidden])`);
  const rub = () => (query ? narrow(menu, [...query].slice(0, -1).join("")) : unfiltered(menu));
  const out = () => (filtering ? unfiltered(menu) : hide());
  if (ctrl) {
    if (name === "n" || name === "j") markMenu(1);
    else if (name === "p" || name === "k") markMenu(-1);
    else if (name === "g" || name === "[") out();
    else if (filtering && name === "u") narrow(menu, "");
    else if (filtering && name === "h") rub();
  } else if (name === "ArrowDown" || (name === "Tab" && !shift)) markMenu(1);
  else if (name === "ArrowUp" || (name === "Tab" && shift)) markMenu(-1);
  else if (name === "Home" || name === "End") markEnd(menu, name === "End");
  else if (name === "Enter") return chosen();
  else if (name === "Escape") out();
  else if (filtering) {
    if (name === "Backspace") rub();
    else if ([...name].length === 1) narrow(menu, query + name);
  } else if (name === "/") narrow(menu, "");
  else if (name === "j") markMenu(1);
  else if (name === "k") markMenu(-1);
  else if (name === "g" || name === "G") markEnd(menu, name === "G");
  else if (name === " " || name === "l" || name === "o") return chosen();
  else if (name === "q" || name === "h" || name === "a") hide();
  return null;
}

export function dialogKey(name, { ctrl = false } = {}) {
  const dialog = dialogEl();
  const input = dialog.querySelector(".dialog input:not([type=checkbox]):not([type=radio])");
  const buttons = [...dialog.querySelectorAll(".dialog-actions button")];
  const labelled = (word) => buttons.find((b) => b.textContent === word);
  if (name === "Enter") (dialog.querySelector(".dialog-actions .primary") ?? buttons.at(-1))?.click();
  else if (name === "Escape" || (ctrl && (name === "g" || name === "["))) {
    const out = labelled("Cancel") ?? labelled("Done") ?? buttons[0];
    if (out) out.click();
    else dialog.remove();
  } else if (input && ctrl && name === "u") {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  } else if (input && !ctrl && (name === "Backspace" || [...name].length === 1)) {
    let from = input.selectionStart ?? input.value.length;
    const to = input.selectionEnd ?? from;
    if (name === "Backspace" && from === to && from > 0) from -= 1;
    input.setRangeText(name === "Backspace" ? "" : name, from, to, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
