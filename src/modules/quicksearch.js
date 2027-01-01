// quicksearch: search the web without opening a tab first. The shortcut drops a search box down from the toolbar
// (search/); "s" in the tree menu's selector mode types into one under the list. The results open in a new tab in
// beside the tab you are on, as its next sibling (or in that tab, if it is empty).
//
// It uses your search engines when that module is there (a keyword picks one: "wk pandas"), else Firefox's.
// The drop-down also suggests bookmarks, and history once Firefox has been asked for it.
//
// Commands:
//   quicksearch:go { text | url, windowId?, here? } -> { opened, error? }   (here: in this tab instead)
//   quicksearch:suggest { text } -> [{ url, title, bookmark }]
//   quicksearch:selection { windowId? } -> the text selected on the page, on one line ("" if none)

import { interpret } from "../lib/websearch.js";
import { suggest, wordsOf } from "../lib/suggest.js";
import * as T from "../lib/tree.js";

// Runs in the page. A field's selection is not the document's, so it is asked first.
const SELECTED = `(() => {
  const a = document.activeElement;
  if (a && (a.localName === "input" || a.localName === "textarea")) {
    if (a.type === "password") return "";
    const part = typeof a.selectionStart === "number" ? a.value.slice(a.selectionStart, a.selectionEnd) : "";
    if (part) return part.slice(0, 2000);
  }
  return String(getSelection()).slice(0, 2000);
})()`;

// One line, and no longer than a search can sensibly be. Firefox reports a selected password as a row of dots, and
// goes on reporting it after you have left the field: that is nothing to search for.
export const tidySelection = (text) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  return /^[●• ]*$/.test(line) ? "" : line;
};

export default {
  name: "quicksearch",
  deps: ["tree", "windows", "tabs", "settings"],

  setup({ api, bus, commands, log, modules }) {
    const { tree, windows, tabs, settings } = modules;

    settings.register("quicksearch", {
      keywordAtEnd: { type: "boolean", label: "“gs keyword” also works at the end of the line (“red panda gs wk”), not only at the start", default: true },
      showKeywords: { type: "boolean", label: "List your engines' keywords while a search is typed (in the drop-down and in selector mode)", default: true },
      suggestBookmarks: { type: "boolean", label: "Suggest matching bookmarks in the drop-down search box", default: true },
      suggestHistory: { type: "boolean", label: "Suggest matching pages from your history there too (Firefox asks your permission)", default: false, permission: "history" },
      showHelp: {
        type: "boolean",
        label: "Show the search keys under the line: Enter opens the results in a new tab, Ctrl+Enter in this tab, Tab completes a keyword, ↓ picks a suggestion, ↑ goes to earlier searches, Esc closes",
        default: true,
      },
    });

    // What Firefox has for the words typed. History is there only with its permission.
    commands.register("quicksearch:suggest", async ({ text }) => {
      const query = wordsOf(text).join(" ");
      if (!query) return [];
      const ask = async (wanted, search) => {
        if (!wanted) return [];
        try {
          return (await search()) ?? [];
        } catch (err) {
          log.warn("could not look up suggestions", err);
          return [];
        }
      };
      const [bookmarks, history] = await Promise.all([
        ask(settings.get("quicksearch", "suggestBookmarks"), () => api.bookmarks.search(query)),
        ask(settings.get("quicksearch", "suggestHistory") && api.history, () => api.history.search({ text: query, startTime: 0, maxResults: 200 })),
      ]);
      return suggest(query, { bookmarks, history });
    });

    // What is selected on the page you are looking at, for the box to start with. Not from password fields, and
    // nothing where Firefox lets no add-on look (about: pages, addons.mozilla.org, the PDF viewer).
    commands.register("quicksearch:selection", async ({ windowId = null }) => {
      const [tab] = await api.tabs.query({ active: true, ...(windowId == null ? { lastFocusedWindow: true } : { windowId }) });
      if (!tab) return "";
      try {
        const found = await api.tabs.executeScript(tab.id, { code: SELECTED, allFrames: true, matchAboutBlank: true });
        return tidySelection(found?.find((s) => tidySelection(s)));
      } catch {
        return "";
      }
    });

    // The next sibling of the tab you are on. Null when it is not in the tree you see (pinned, or outside the folder).
    const beside = (tab, windowId) => {
      const all = tree.all();
      const node = tab && !tab.pinned ? all[tabs.nodeIdOf(tab.id)] : null;
      return node && T.inView(all, node, windows.getView(windowId)) ? T.placeAfter(all, node.id, { type: "tab" }) : null;
    };

    const engines = async () => {
      try {
        return await commands.run("engines:list");
      } catch {
        return { engines: [], dropEngine: "" }; // the engines module is off
      }
    };

    commands.register("quicksearch:go", async ({ text, url = null, windowId = null, here = false }) => {
      const data = url ? null : await engines();
      const what = url ? { url } : interpret(text, data.engines, data.dropEngine, { atEnd: settings.get("quicksearch", "keywordAtEnd") });
      if (!what) return { opened: 0 };
      const wid = windowId ?? (await api.windows.getLastFocused()).id;
      const [tab] = await api.tabs.query({ active: true, windowId: wid });
      if (here && tab) {
        if (what.url) await api.tabs.update(tab.id, { url: what.url });
        else await api.search.search({ query: what.query, tabId: tab.id });
        return { opened: 1 };
      }
      const spot = beside(tab, wid) ?? { parentId: windows.getView(wid).folderId ?? null };
      // "into" is only used if the tab you are on is empty.
      const place = { windowId: wid, ...spot, into: (tab && tabs.nodeIdOf(tab.id)) ?? null };
      return what.url
        ? commands.run("tab:openUrls", { ...place, urls: [what.url], switchTo: true })
        : commands.run("tab:search", { ...place, text: what.query, switchTo: true });
    }, { title: "Search the web" });

    // The box is a page of its own in the toolbar button's drop-down, put there just for this. openPopup() must be
    // called while Firefox still counts the key press, so nothing is awaited before it.
    function openBox(windowId) {
      const target = windowId != null ? { windowId } : {};
      const reset = () => Promise.resolve(api.browserAction.setPopup({ ...target, popup: null })).catch(() => {});
      try {
        Promise.resolve(api.browserAction.setPopup({ ...target, popup: api.runtime.getURL("src/search/search.html") })).catch(() => {});
        Promise.resolve(api.browserAction.openPopup()).catch((err) => log.warn("could not open the search box", err)).then(reset);
      } catch (err) {
        log.warn("could not open the search box", err);
        reset();
      }
    }

    const onCommand = (name, tab) => (name === "search-box" ? openBox(tab?.windowId) : undefined);
    api.commands?.onCommand?.addListener(onCommand);
    const offPressed = bus.on("shortcut:pressed", ({ name, tab }) => onCommand(name, tab));
    return {
      teardown: () => {
        api.commands?.onCommand?.removeListener?.(onCommand);
        offPressed();
      },
    };
  },
};
