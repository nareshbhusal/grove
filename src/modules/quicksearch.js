// quicksearch: search the web without opening a tab first. The shortcut drops a search box down from the toolbar
// (search/); "s" in the tree menu's selector mode types into one under the list. The results open in a new tab in
// beside the tab you are on, as its next sibling (or in that tab, if it is empty).
//
// It uses your search engines when that module is there (a keyword picks one: "wk pandas"), else Firefox's.
//
// Commands:
//   quicksearch:go { text, windowId?, here? } -> { opened, error? }   (here: in this tab instead)

import { interpret } from "../lib/websearch.js";
import * as T from "../lib/tree.js";

export default {
  name: "quicksearch",
  deps: ["tree", "windows", "tabs", "settings"],

  setup({ api, commands, log, modules }) {
    const { tree, windows, tabs, settings } = modules;

    settings.register("quicksearch", {
      showKeywords: { type: "boolean", label: "List your engines' keywords while a search is typed (in the drop-down and in selector mode)", default: true },
      showHelp: {
        type: "boolean",
        label: "Show the search keys under the line: Enter opens the results in a new tab, Ctrl+Enter in this tab, Tab completes a keyword, ↑ ↓ go through earlier searches, Esc closes",
        default: true,
      },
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

    commands.register("quicksearch:go", async ({ text, windowId = null, here = false }) => {
      const data = await engines();
      const what = interpret(text, data.engines, data.dropEngine);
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
    return { teardown: () => api.commands?.onCommand?.removeListener?.(onCommand) };
  },
};
