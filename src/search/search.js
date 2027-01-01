// The search box (modules/quicksearch.js opens it). The background does the searching and the suggesting.

import { connect, cmd } from "../sidebar/ui/client.js";
import { followTheme } from "../sidebar/ui/theme.js";
import { createHistory } from "../lib/history.js";
import { interpret, offers, complete, wantsPages, withKeyword } from "../lib/websearch.js";

const $ = (id) => document.getElementById(id);
const input = $("q");
let engines = [];
let chosen = "";
let options = {};
let listed = null; // the engines in the list as it stands
let pages = []; // suggested bookmarks and history
let selected = -1; // which of them ↓ has reached
let typed = ""; // the line as you typed it, not as recalled from earlier searches
let asked = 0; // only the answer to the last question counts
let timer = null;
const history = createHistory("grove:web-history");
const ROW = 24; // one line in the list (search.css)
const ROWS = 8; // how many show before it scrolls

const suggesting = () => options.suggestBookmarks !== false || options.suggestHistory === true;
const rules = () => ({ atEnd: options.keywordAtEnd !== false }); // how the line is read (lib/websearch.js)

function show() {
  const what = interpret(input.value, engines, chosen, rules());
  const page = pages[selected];
  $("what").textContent = page ? `→ Open ${page.url}` : what ? `→ ${what.label}${what.kind === "engine" && what.query ? `: ${what.query}` : ""}` : "";
  $("hint").hidden = options.showHelp === false;
  $("hint").textContent = `Enter new tab · Ctrl+Enter this tab · Tab completes a keyword · ${suggesting() ? "↓ suggestions · ↑ earlier searches" : "↑ ↓ earlier searches"} · Esc close`;
  // Firefox resizes the drop-down, a beat behind, whenever the page changes height: with a list that grew and
  // shrank as you typed, things jumped about. So the list keeps one height while you type.
  const keywords = options.showKeywords === false ? 0 : Math.min(engines.length, ROWS);
  $("list").style.height = `${(suggesting() ? ROWS : keywords) * ROW}px`;
  showEngines();
  showPages();
}

function showEngines() {
  const keywordsOnly = suggesting() && input.value.trim() !== "";
  const list = options.showKeywords === false ? [] : offers(input.value, engines, { keywordsOnly, ...rules() });
  const ids = list.map((e) => e.id).join();
  if (ids === listed) return; // nothing to redraw
  listed = ids;
  $("engines").replaceChildren(...list.map((e) => {
    const li = document.createElement("li");
    const key = document.createElement("code");
    key.textContent = e.keyword;
    li.append(key, document.createTextNode(e.name));
    li.addEventListener("click", () => {
      if (e.keyword) input.value = withKeyword(input.value, e.keyword, rules());
      input.focus();
      changed();
    });
    return li;
  }));
  $("list").scrollTop = 0;
}

const span = (name, text) => {
  const el = document.createElement("span");
  el.className = name;
  el.textContent = text;
  return el;
};

function showPages() {
  $("pages").replaceChildren(...pages.map((p, i) => {
    const li = document.createElement("li");
    li.setAttribute("aria-selected", String(i === selected));
    li.title = p.url;
    li.append(span("mark", p.bookmark ? "★" : ""), span("title", p.title || p.url), span("url", p.url.replace(/^https?:\/\/(www\.)?/, "")));
    li.addEventListener("click", (e) => open(p.url, e.ctrlKey || e.metaKey));
    return li;
  }));
  $("pages").children[selected]?.scrollIntoView({ block: "nearest" });
}

// Ask for what goes with the line. The old suggestions stay until the new ones are in.
function lookUp() {
  clearTimeout(timer);
  const n = ++asked;
  const text = input.value;
  if (!suggesting() || !wantsPages(text, engines, rules())) {
    pages = [];
    selected = -1;
    return;
  }
  timer = setTimeout(async () => {
    const found = await cmd("quicksearch:suggest", { text }).catch(() => []);
    if (n !== asked) return;
    const at = pages[selected]?.url;
    pages = Array.isArray(found) ? found : [];
    selected = pages.findIndex((p) => p.url === at);
    show();
  }, 60);
}

function changed() {
  typed = input.value;
  selected = -1;
  history.rewind(input.value);
  lookUp();
  show();
}

function set(text) {
  input.value = text;
  selected = -1;
  lookUp();
  show();
}

async function open(url, here) {
  try {
    const result = await cmd("quicksearch:go", { url, windowId, here });
    if (result?.error) return void ($("what").textContent = result.error);
    window.close();
  } catch (err) {
    $("what").textContent = err.message;
  }
}

async function go(here) {
  if (pages[selected]) return open(pages[selected].url, here);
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

input.addEventListener("input", changed);
// Firefox hands a drop-down the keyboard a moment after it opens, and doing so can take the cursor out of the line:
// the keys then arrive at the page and are lost. So the line takes the cursor back when the page gets the keyboard,
// and keys are listened for on the page (focusing the line while a key is going down still types it there).
window.addEventListener("focus", () => input.focus());
window.addEventListener("keydown", (e) => {
  if (document.activeElement !== input) input.focus();
  if (e.isComposing) return;
  const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "k");
  const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "j");
  const recalling = input.value !== typed; // going through earlier searches: ↓ comes back through them
  if (e.key === "Enter") go(e.ctrlKey || e.metaKey);
  else if (down && !recalling && pages.length) select(Math.min(selected + 1, pages.length - 1));
  else if (up && selected >= 0) select(selected - 1);
  else if (up || down) set(history.go(up ? -1 : 1));
  else if (e.ctrlKey && (e.key === "p" || e.key === "n")) set(history.go(e.key === "p" ? -1 : 1));
  else if (e.key === "Tab" && !e.shiftKey) {
    input.value = complete(input.value, engines, rules());
    changed();
  } else if (e.ctrlKey && e.key === "u") {
    input.value = "";
    changed();
  }
  else if (e.ctrlKey && e.key === "g") window.close();
  else return;
  e.preventDefault();
});

function select(i) {
  selected = i;
  show();
}

const { id: windowId } = await browser.windows.getCurrent();
const theme = followTheme({ windowId, surface: "popup" });
connect((state) => {
  theme(state.settings?.appearance?.followTheme !== false);
  const next = state.settings?.quicksearch ?? {};
  // Redrawn only when these change: the state is pushed often, and the list may be scrolled.
  if (["showKeywords", "showHelp", "suggestBookmarks", "suggestHistory", "keywordAtEnd"].every((k) => next[k] === options[k])) return;
  options = next;
  lookUp();
  show();
}, { windowId, surface: "search" });
input.focus();
history.load();
// What was selected on the page goes in the line, selected: Enter searches it, typing replaces it, → keeps it
// and goes on after it. Not if you have started typing by the time it comes.
cmd("quicksearch:selection", { windowId }).then((text) => {
  if (!text || input.value) return;
  input.value = text;
  input.select();
  changed();
}, () => {});
cmd("engines:list").then((data) => {
  engines = data.engines ?? [];
  chosen = data.dropEngine ?? "";
  lookUp();
  show();
}, () => {});
