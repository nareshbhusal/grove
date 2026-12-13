// session: switches that last until the browser closes and live outside the settings page.
//
// "Vim keys off for this tab": things you decide in the moment, about one tab or one site, that should not be
// saved or turn into a setting. They are held in memory only, so a restart clears them, and a tab's own switches
// go when the tab closes.
//
// A module offers a switch by registering it; this module draws a submenu on a tab's right-click menu (named by
// the switch's `group`, switches of one group share a submenu) and keeps the state. The module reads the switch back when it acts:
//
//   session.register("vim", { group: "Vim keys", noun: "vim keys", scopes: ["tab", "site", "all"], when: ({ url }) => …, extras: (ctx) => [items] })
//   session.isOff("vim", { tabId, url })          -> true when it is off for that tab, that site, or everywhere
//   session.isOff("vim", {})                      -> only the "everywhere" switch counts
//   session.toggle("vim", "tab", { tabId })       -> the new state (true = off)
//
// Scopes: "tab" (that browser tab, wherever it goes), "site" (host and port, without www), "all" (everywhere).
// Events: session:changed { key }.
//
// Commands: session:toggle { key, scope, id }  id is the tab's row, session:state { id } -> what is switched off

import { siteOf } from "../lib/util.js";

export default {
  name: "session",
  deps: ["tree", "tabs"],

  setup({ api, bus, commands, hooks, modules }) {
    const { tree, tabs } = modules;
    const defs = new Map(); // key -> { group, noun, scopes, when, extras }
    const state = new Map(); // key -> { tabs: Set, sites: Set, all: bool }
    const of = (key) => {
      if (!state.has(key)) state.set(key, { tabs: new Set(), sites: new Set(), all: false });
      return state.get(key);
    };

    function register(key, def) {
      defs.set(key, { group: key, noun: key, scopes: ["tab", "site"], when: () => true, extras: () => [], ...def });
    }

    function flags(key, { tabId = null, url = null } = {}) {
      const s = of(key);
      const site = url ? siteOf(url) : "";
      return { tab: tabId != null && s.tabs.has(tabId), site: !!site && s.sites.has(site), all: s.all };
    }
    const isOff = (key, ctx = {}) => {
      const f = flags(key, ctx);
      return f.tab || f.site || f.all;
    };

    async function toggle(key, scope, { tabId = null, url = null }) {
      const s = of(key);
      let now;
      if (scope === "all") now = s.all = !s.all;
      else if (scope === "tab") {
        if (tabId == null) throw new Error("That tab is not open.");
        now = !s.tabs.has(tabId);
        now ? s.tabs.add(tabId) : s.tabs.delete(tabId);
      } else if (scope === "site") {
        const site = siteOf(url);
        if (!site) throw new Error("Only web pages have a site.");
        now = !s.sites.has(site);
        now ? s.sites.add(site) : s.sites.delete(site);
      } else throw new Error(`No such scope: ${scope}`);
      await bus.emit("session:changed", { key, scope, off: now });
      return now;
    }

    // The tab behind a row, with its live address.
    async function target(id) {
      const tabId = tabs.tabIdOf(id);
      if (tabId == null) return { tabId: null, url: tree.get(id)?.url ?? null };
      const live = await api.tabs.get(tabId).catch(() => null);
      return { tabId, url: live?.url ?? tree.get(id)?.url ?? null };
    }

    commands.register("session:toggle", async ({ key, scope, id }) => {
      if (!defs.has(key)) throw new Error(`No such switch: ${key}`);
      return toggle(key, scope, await target(id));
    }, { title: "Switch something off or on for now" });

    commands.register("session:state", async ({ id }) => {
      const t = await target(id);
      return Object.fromEntries([...defs.keys()].map((k) => [k, flags(k, t)]));
    });

    // ---- the menu ----------------------------------------------------------

    hooks.tap("ui:menu", async (items, { node, selection }) => {
      if (selection || node?.type !== "tab") return items;
      const t = await target(node.id);
      if (t.tabId == null) return items;
      const site = siteOf(t.url);
      const groups = new Map(); // submenu title -> items
      for (const [key, def] of defs) {
        const ctx = { node, tabId: t.tabId, url: t.url, site };
        if (!def.when(ctx)) continue;
        const f = flags(key, t);
        const mine = [];
        const item = (scope, label) => ({ id: `session-${key}-${scope}`, label, command: "session:toggle", args: { key, scope, id: node.id } });
        if (def.scopes.includes("tab")) mine.push(item("tab", `Turn ${def.noun} ${f.tab ? "on" : "off"} for this tab`));
        if (def.scopes.includes("site") && site) mine.push(item("site", `Turn ${def.noun} ${f.site ? "on" : "off"} on ${site} for this session`));
        if (def.scopes.includes("all")) mine.push(item("all", f.all ? `Resume ${def.noun}` : `Pause ${def.noun} everywhere for this session`));
        mine.push(...(def.extras(ctx) ?? []));
        if (!mine.length) continue;
        const list = groups.get(def.group) ?? [];
        groups.set(def.group, [...list, ...(list.length ? [{ id: `session-${key}-sep`, separator: true }] : []), ...mine]);
      }
      if (!groups.size) return items;
      const made = [...groups].map(([title, children]) => ({ id: `session-${title}`, label: `${title}…`, children }));
      // Above the closing items (they start after the separator named sep3), else at the end.
      const at = items.findIndex((i) => i.id === "sep2" || i.id === "sep3");
      return at < 0 ? [...items, ...made] : [...items.slice(0, at), ...made, ...items.slice(at)];
    }, { priority: 60 });

    const onRemoved = (tabId) => {
      for (const s of state.values()) s.tabs.delete(tabId);
    };
    api.tabs.onRemoved.addListener(onRemoved);

    return {
      exports: { register, isOff, flags, toggle },
      teardown() { api.tabs.onRemoved.removeListener(onRemoved); },
    };
  },
};
