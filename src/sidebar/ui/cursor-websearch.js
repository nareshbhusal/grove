// "s" in the keyboard cursor: a line under the list to type a web search into. The keys may be coming from the web
// page, so there is no field: the text is built here. Results open in a new tab (Ctrl+Enter: in this one).

import { cmd, run } from "./client.js";
import { findKey } from "../../lib/cursor.js";
import { createHistory } from "../../lib/history.js";
import { interpret, offers, complete } from "../../lib/websearch.js";

export function createWebSearch({ getState, getWindowId, repaint, leave }) {
  const rules = () => ({ atEnd: getState?.()?.settings?.quicksearch?.keywordAtEnd !== false });
  let typing = false;
  let text = "";
  let engines = [];
  let chosen = "";
  const history = createHistory("grove:web-history");

  async function go(here) {
    const query = text.trim();
    typing = false;
    if (!query) return repaint();
    await history.add(query);
    await run("quicksearch:go", { text: query, windowId: getWindowId(), here });
    return leave();
  }

  function set(next) {
    text = next;
    history.rewind(next);
  }

  return {
    typing: () => typing,
    start() {
      typing = true;
      set("");
      history.load();
      cmd("engines:list").then((data) => {
        engines = data.engines ?? [];
        chosen = data.dropEngine ?? "";
        repaint();
      }, () => {});
    },
    stop() {
      typing = false;
    },
    // -> true if the key was taken
    key(name, mods) {
      if (mods.alt || mods.meta) return false;
      if (name === "Enter" && mods.ctrl) return go(true), true;
      if (name === "Tab") return set(complete(text, engines, rules())), true;
      const res = findKey(text, name, mods);
      if (!res.used) return !mods.ctrl;
      if (res.do === "cancel") typing = false;
      else if (res.do === "confirm") go(false);
      else if (res.do === "older" || res.do === "newer") text = history.go(res.do === "older" ? -1 : 1);
      else if (!res.do && res.text !== text) set(res.text);
      return true;
    },
    // For the line under the list: what is typed, and what Enter will do with it.
    status() {
      const what = interpret(text, engines, chosen, rules());
      return `search: ${text}▏${what ? `\n→ ${what.label}` : ""}`;
    },
    // The keywords that fit what is typed so far, for the list under it (it scrolls when there are many).
    keywords: () => offers(text, engines, rules()).map((e) => e.keyword).filter(Boolean),
  };
}
