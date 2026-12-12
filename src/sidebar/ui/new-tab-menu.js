// The little arrow beside "New tab" (and a right-click on the button): a menu of the search engines from the
// settings. Pick one, type what to look for, and the search opens in a new tab in the panel you are looking at.
// It only talks to the background through the engines:* commands, so it is inert if that module is off.

import { cmd, run } from "./client.js";
import { askText } from "./dialog.js";

export function createNewTabMenu({ showMenu, getWindowId, getPanelId }) {
  async function open(e, anchor) {
    let data = { engines: [], dropEngine: "" };
    try { data = await cmd("engines:list"); } catch { /* module off: the menu still offers a plain new tab */ }
    const list = data.engines ?? [];
    const r = anchor?.getBoundingClientRect?.();
    const at = r ? { clientX: r.left, clientY: r.bottom + 2 } : e;
    const items = [{ label: "New tab", onSelect: () => run("tab:new", { windowId: getWindowId(), panelId: getPanelId() }) }, { separator: true }];
    if (list.length) {
      items.push({ heading: "Search with…" });
      for (const eng of list) {
        items.push({
          label: `${eng.name}${eng.keyword ? `  ·  ${eng.keyword}` : ""}${eng.id === data.dropEngine ? "  ·  dropped text" : ""}`,
          onSelect: async () => {
            const query = await askText(`Search ${eng.name} for`);
            if (query) run("engines:open", { id: eng.id, query, windowId: getWindowId(), panelId: getPanelId() });
          },
        });
      }
    } else {
      items.push({ label: "Add search engines in Settings…", onSelect: () => browser.runtime.openOptionsPage() });
    }
    showMenu(at, items);
  }
  return { open };
}
