// bridge: the only door between the background and the UI pages (sidebar,
// options). Pages never touch the store or other modules directly.
//
//   page -> background   runtime.sendMessage({ type: "cmd", name, args })  -> result
//   background -> page   a long-lived port named "grove-ui" receives
//                        { type: "state", state } whenever anything changes
//
// Extension points for other modules:
//   hooks "ui:state"   (state, ctx)        add data to what the UI receives
//   hooks "ui:menu"    (items, { node, selection })   add context-menu items
//                      node: the row, or null; selection: ids when several rows are selected
//     item: { id, label, command, args?, separator?, danger? }

import { debounce } from "../lib/util.js";
import * as T from "../lib/tree.js";

export default {
  name: "bridge",
  deps: ["tree", "panels", "windows", "tabs", "settings"],

  setup({ api, bus, hooks, commands, store, log, modules }) {
    const { tree, windows, tabs } = modules;
    // port -> { private }. A port is normal until it says which window it belongs to
    // and the background confirms that window is private.
    const ports = new Map();
    // windowId -> until when a sidebar that connects there should open its search
    const wantsSearch = new Map();

    // One state per audience. Private tabs exist only in memory and only ever go to the
    // sidebar of a private window; everything else gets the same state it always did.
    async function buildState({ private: priv = false } = {}) {
      const nodes = T.visibleTo(tree.all(), priv);
      // Only windows of the same kind are listed, so a private window's panel and tab ids
      // never reach a normal sidebar either.
      const wins = windows.windowIds().filter((w) => windows.isPrivate(w) === priv);
      const base = {
        private: priv,
        panels: store.get("panels").filter((p) => !!p.private === priv),
        nodes,
        activePanels: Object.fromEntries(wins.map((w) => [w, windows.getView(w).panelId])),
        views: Object.fromEntries(wins.map((w) => [w, windows.getView(w)])),
        activeNodes: Object.fromEntries(
          wins.map((w) => {
            const id = tabs.activeNode(w) ?? null;
            return [w, id && nodes[id] ? id : null];
          })
        ),
        rules: store.get("rules") ?? [],
        settings: store.get("settings"),
      };
      return hooks.run("ui:state", base, { private: priv });
    }

    let sending = false;
    let again = false;
    async function push() {
      if (sending) {
        again = true;
        return;
      }
      sending = true;
      try {
        do {
          again = false;
          if (ports.size === 0) break;
          const cache = new Map(); // build each audience's state once
          for (const [p, scope] of [...ports]) {
            try {
              if (!cache.has(scope.private)) cache.set(scope.private, await buildState(scope));
              p.postMessage({ type: "state", state: cache.get(scope.private) });
            } catch {
              ports.delete(p);
            }
          }
        } while (again);
      } finally {
        sending = false;
      }
    }
    const schedulePush = debounce(push, 30);

    // Bookmarks are the browser's, shared by every window (private ones too), so the notice goes to all.
    bus.on("bookmarks:changed", () => {
      for (const p of [...ports.keys()]) {
        try { p.postMessage({ type: "bookmarks" }); } catch { ports.delete(p); }
      }
    });
    // A short message for one window's sidebar (it shows as a toast).
    function notify(windowId, text) {
      for (const [p, s] of [...ports]) {
        if (s.windowId !== windowId) continue;
        try { p.postMessage({ type: "toast", text }); } catch { ports.delete(p); }
      }
    }

    // The pages of one kind (its sidebar, say) in one window.
    const surfaces = (windowId, surface) => [...ports].filter(([, s]) => s.windowId === windowId && s.surface === surface);
    function post(windowId, surface, message) {
      let sent = false;
      for (const [p] of surfaces(windowId, surface)) {
        try { p.postMessage(message); sent = true; } catch { ports.delete(p); }
      }
      return sent;
    }

    for (const ev of [
      "tree:changed", "panel:changed", "panel:deleted", "window:viewChanged",
      "tab:activated", "settings:changed", "store:changed", "containers:changed",
    ]) {
      bus.on(ev, schedulePush);
    }

    const onConnect = (port) => {
      if (port.name !== "grove-ui") return;
      const scope = { private: false };
      ports.set(port, scope);
      port.onDisconnect.addListener(() => {
        ports.delete(port);
        if (scope.windowId != null) bus.emit("ui:disconnected", { windowId: scope.windowId, surface: scope.surface });
      });
      const send = () =>
        buildState(scope)
          .then((state) => port.postMessage({ type: "state", state }))
          .catch((e) => log.error(e));
      port.onMessage.addListener(async (msg) => {
        if (msg?.type !== "hello") return;
        // Never trust the page's word for it: ask the browser whether that window is private.
        if (msg.windowId != null) {
          const win = await api.windows.get(msg.windowId).then((w) => w, () => null);
          scope.private = !!win?.incognito;
          if (win) scope.windowId = msg.windowId;
          scope.surface = typeof msg.surface === "string" ? msg.surface : null;
        }
        await send();
        if (scope.windowId != null) bus.emit("ui:connected", { windowId: scope.windowId, surface: scope.surface });
        // A sidebar that was opened in order to search: it opens the search as soon as it can.
        if (scope.windowId != null && (wantsSearch.get(scope.windowId) ?? 0) > Date.now()) {
          wantsSearch.delete(scope.windowId);
          port.postMessage({ type: "search" });
        }
      });
      send();
    };
    api.runtime.onConnect.addListener(onConnect);

    const onMessage = (msg) => {
      if (!msg || msg.type !== "cmd") return undefined;
      return commands
        .run(msg.name, msg.args ?? {})
        .then((result) => ({ ok: true, result }))
        .catch((err) => {
          log.error(`command ${msg.name} failed`, err);
          return { ok: false, error: String(err?.message ?? err) };
        });
    };
    api.runtime.onMessage.addListener(onMessage);

    // ---- commands for the UI ---------------------------------------------

    // One row, or `ids` (several selected rows, in the order they appear).
    commands.register("ui:menu", async ({ id = null, ids = null }) => {
      const selection = Array.isArray(ids) && ids.length > 1 ? ids.filter((i) => tree.get(i)) : null;
      const node = selection ? null : tree.get(id) ?? null;
      const items = await hooks.run("ui:menu", [], { node, selection });
      return items;
    });

    // The "/" key: open the search field in this window's sidebar, opening the sidebar first if it is closed.
    commands.register("ui:search", async ({ windowId }) => {
      const here = [...ports].filter(([, s]) => s.windowId === windowId && s.surface !== "popup");
      if (here.length) {
        for (const [p] of here) p.postMessage({ type: "search" });
        // Already open: asking Firefox to "open" it again is how an extension moves the keyboard focus into it
        // (the page itself cannot). If Firefox refuses, the field still opens; click it.
        try { await api.sidebarAction?.open(); } catch { /* not from a key press */ }
        return true;
      }
      wantsSearch.set(windowId, Date.now() + 5000);
      try {
        await api.sidebarAction.open(); // Firefox only allows this in answer to a key press or click
        return true;
      } catch (err) {
        wantsSearch.delete(windowId);
        log.warn("could not open the sidebar to search", err);
        return false;
      }
    });

    commands.register("ui:state", () => buildState());
    commands.register("commands:list", () => commands.list());

    // Keyboard shortcuts declared in manifest.json map straight onto commands.
    const onCommand = async (name) => {
      const win = await api.windows.getLastFocused().catch(() => null);
      if (!win) return;
      const windowId = win.id;
      if (name === "panel-next") return commands.run("panel:next", { windowId });
      if (name === "panel-prev") return commands.run("panel:prev", { windowId });
      if (name === "outdent-tab") return commands.run("tab:outdentActive", { windowId });
    };
    api.commands?.onCommand.addListener(onCommand);
    const offPressed = bus.on("shortcut:pressed", ({ name }) => onCommand(name));

    return {
      exports: { push, buildState, notify, post, hasSurface: (windowId, surface) => surfaces(windowId, surface).length > 0 },
      teardown() {
        api.runtime.onConnect.removeListener(onConnect);
        api.runtime.onMessage.removeListener(onMessage);
        api.commands?.onCommand.removeListener(onCommand);
        offPressed();
      },
    };
  },
};
