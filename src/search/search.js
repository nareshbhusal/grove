// The search box (modules/quicksearch.js opens it). The background does the searching.

import { connect, cmd } from "../sidebar/ui/client.js";
import { followTheme } from "../sidebar/ui/theme.js";
import { createHistory } from "../lib/history.js";
import { interpret, offers, complete } from "../lib/websearch.js";

const $ = (id) => document.getElementById(id);
const input = $("q");
let engines = [];
let chosen = "";
let options = {};
let listed = null; // the engines in the list as it stands
const history = createHistory("grove:web-history");
const ROW = 24; // one engine in the list (search.css)

function show() {
  const what = interpret(input.value, engines, chosen);
  $("what").textContent = what ? `→ ${what.label}${what.kind === "engine" && what.query ? `: ${what.query}` : ""}` : "";
  $("hint").hidden = options.showHelp === false;
  // Firefox resizes the drop-down, a beat behind, whenever the page changes height: with a list that grew and
  // shrank as you typed, things jumped about. So the list keeps one height, set by how many engines there are.
  const list = options.showKeywords === false ? [] : offers(input.value, engines);
  $("engines").style.height = `${options.showKeywords === false ? 0 : Math.min(engines.length, 8) * ROW}px`;
  const ids = list.map((e) => e.id).join();
  if (ids === listed) return; // nothing to redraw
  listed = ids;
  $("engines").replaceChildren(...list.map((e) => {
    const li = document.createElement("li");
    const key = document.createElement("code");
    key.textContent = e.keyword;
    li.append(key, document.createTextNode(e.name));
    li.addEventListener("click", () => {
      if (e.keyword) input.value = `${input.value.match(/^\s*gs\s+/i)?.[0] ?? ""}${e.keyword} `;
      input.focus();
      show();
    });
    return li;
  }));
  $("engines").scrollTop = 0;
}

function set(text) {
  input.value = text;
  show();
}

async function go(here) {
  const text = input.value.trim();
  if (!text) return;
  await history.add(text);
  try {
    const result = await cmd("quicksearch:go", { text, windowId, here });
    if (result?.error) return void ($("what").textContent = result.error);
    window.close();
  } catch (err) {
    $("what").textContent = err.message;
  }
}

input.addEventListener("input", () => {
  history.rewind(input.value);
  show();
});
// Firefox hands a drop-down the keyboard a moment after it opens, and doing so can take the cursor out of the line:
// the keys then arrive at the page and are lost. So the line takes the cursor back when the page gets the keyboard,
// and keys are listened for on the page (focusing the line while a key is going down still types it there).
window.addEventListener("focus", () => input.focus());
window.addEventListener("keydown", (e) => {
  if (document.activeElement !== input) input.focus();
  if (e.isComposing) return;
  const older = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
  const newer = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
  if (e.key === "Enter") go(e.ctrlKey || e.metaKey);
  else if (older || newer) set(history.go(older ? -1 : 1));
  else if (e.key === "Tab" && !e.shiftKey) {
    set(complete(input.value, engines));
    history.rewind(input.value);
  } else if (e.ctrlKey && e.key === "u") set("");
  else if (e.ctrlKey && e.key === "g") window.close();
  else return;
  e.preventDefault();
});

const { id: windowId } = await browser.windows.getCurrent();
const theme = followTheme({ windowId, surface: "popup" });
connect((state) => {
  theme(state.settings?.appearance?.followTheme !== false);
  const next = state.settings?.quicksearch ?? {};
  // Redrawn only when these change: the state is pushed often, and the list may be scrolled.
  if (next.showKeywords === options.showKeywords && next.showHelp === options.showHelp) return;
  options = next;
  show();
}, { windowId, surface: "search" });
input.focus();
history.load();
cmd("engines:list").then((data) => {
  engines = data.engines ?? [];
  chosen = data.dropEngine ?? "";
  show();
}, () => {});
