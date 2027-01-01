// walk: Alt+Up / Alt+Down (or Alt+K / Alt+J) go up and down the tabs as the sidebar lists them (changeable in
// Settings -> Shortcuts).
//
//   walk.enabled       the keys do this at all
//   walk.keys          "arrows" | "jk" | "both". Firefox holds shortcuts, so a pair that is off is taken off there,
//                      and pages get those keys back
//   walk.mode          "switch"  go to the tab above / below
//                      "select"  move a highlight only: the tree menu opens (drop-down or sidebar, as set for it),
//                                Enter opens the tab, Esc leaves you where you were
//   walk.skipUnloaded  pass over tabs that are not loaded
//
// While the tree menu is up the keys move in it, whichever mode is set.
// Every press that reaches Grove is written to the diagnostics log with what came of it, so "the keys do nothing"
// can be told apart: no line at all means Firefox never passed the key on.

import { walkOrder, nextTab } from "../lib/walk.js";

const DIRS = { "walk-up": -1, "walk-down": 1, "walk-up-jk": -1, "walk-down-jk": 1 };
// The two pairs of shortcuts and what each is usually bound to (as in the manifest).
const PAIRS = { arrows: { "walk-up": "Alt+Up", "walk-down": "Alt+Down" }, jk: { "walk-up-jk": "Alt+K", "walk-down-jk": "Alt+J" } };

export default {
  name: "walk",
  deps: ["tree", "tabs", "windows", "settings", "switcher", "diagnostics"],

  async setup({ api, bus, commands, store, log, modules }) {
    const { tree, tabs, windows, settings, switcher, diagnostics } = modules;
    const note = (dir, result) => diagnostics.log("walk", { dir: dir < 0 ? "up" : "down", result });

    // J and K became part of the default. A default is written to storage when first seen, so an earlier install
    // holds "arrows" whether or not anyone chose it: it is moved over, once.
    store.defaults("walk", {});
    const own = store.get("walk");
    if (!own.jkByDefault) {
      if (store.get("settings")?.walk?.keys === "arrows") store.update("settings", (all) => void (all.walk.keys = "both"), { silent: true });
      store.set("walk", { ...own, jkByDefault: true }, { silent: true });
    }

    settings.register("walk", {
      enabled: { type: "boolean", label: "Go up and down the tabs from the keyboard, as the sidebar lists them", default: true },
      keys: {
        type: "select",
        label: "With which keys (each can be changed under Shortcuts)",
        default: "both",
        options: [["arrows", "Alt+Up / Alt+Down"], ["jk", "Alt+K / Alt+J"], ["both", "both"]],
      },
      mode: {
        type: "select",
        label: "What they do",
        default: "switch",
        options: [["switch", "go to that tab"], ["select", "only highlight it; Enter opens"]],
      },
      skipUnloaded: { type: "boolean", label: "Pass over tabs that are not loaded", default: true },
    });

    // Put the shortcuts as the settings say. At startup only the obvious is mended (a shortcut you chose yourself is
    // left alone); when you change the setting it is applied in full.
    async function applyKeys({ startup = false } = {}) {
      if (!api.commands?.update) return;
      const on = settings.get("walk", "enabled");
      const which = settings.get("walk", "keys");
      const now = new Map((await api.commands.getAll()).map((c) => [c.name, c.shortcut ?? ""]));
      for (const [pair, names] of Object.entries(PAIRS)) {
        const wanted = on && (which === pair || which === "both");
        for (const [name, usual] of Object.entries(names)) {
          const has = now.get(name);
          if (has === undefined) continue;
          try {
            if (wanted && !has) await api.commands.update({ name, shortcut: usual });
            else if (!wanted && has && (!startup || has === usual)) await api.commands.update({ name, shortcut: "" });
          } catch (err) {
            log.warn(`could not set the shortcut for ${name}`, err);
          }
        }
      }
    }
    const onSetting = ({ module, key }) => {
      if (module === "walk" && (key === "keys" || key === "enabled")) applyKeys().then(() => bus.emit("shortcuts:changed", {}));
    };
    bus.on("settings:changed", onSetting);
    await applyKeys({ startup: true }).catch((err) => log.warn("could not look at the shortcuts", err));

    async function step(windowId, dir) {
      const here = await api.tabs.query({ windowId });
      const active = here.find((t) => t.active);
      const byNode = new Map();
      for (const t of here) {
        const id = tabs.nodeIdOf(t.id);
        if (id) byNode.set(id, t);
      }
      const nodes = tree.all();
      const view = windows.getView(windowId);
      const pinned = here.filter((t) => t.pinned).sort((a, b) => a.index - b.index).map((t) => tabs.nodeIdOf(t.id)).filter(Boolean);
      const skip = !!settings.get("walk", "skipUnloaded");
      const order = walkOrder(nodes, view.panelId, view.folderId, pinned);
      const from = tabs.nodeIdOf(active?.id);
      const target = nextTab(order, from, dir, (id) => {
        const tab = byNode.get(id);
        if (tab) return !(skip && tab.discarded);
        // Not in this window: a saved, closed tab counts as not loaded. One open in another window is left there.
        return !skip && tabs.tabIdOf(id) == null;
      });
      if (!target) {
        const others = order.filter((x) => x.id !== from && x.shown).length;
        note(dir, others
          ? `nothing to go to: the other ${others} in sight here are not loaded (Settings lets the keys load them)`
          : "nothing to go to: no other tab in sight in this panel or folder");
        return target;
      }
      await commands.run("tab:activate", { id: target, windowId });
      const node = tree.all()[target];
      note(dir, active?.incognito ? "went to (private tab)" : `went to “${node?.customTitle || node?.title || node?.url || "New tab"}”`);
      return target;
    }

    // One step at a time: a held key must go on from where the last one landed.
    let queue = Promise.resolve();
    const walk = (windowId, dir) =>
      (queue = queue.then(() => step(windowId, dir)).catch((err) => {
        note(dir, `failed: ${err.message}`);
        log.warn("could not step to the next tab", err);
      }));
    commands.register("walk:step", ({ windowId, dir }) => walk(windowId, dir < 0 ? -1 : 1));

    const onCommand = (name, tab, relayed = false) => {
      const dir = DIRS[name];
      if (!dir) return;
      if (!settings.get("walk", "enabled")) return note(dir, "ignored: switched off in Settings");
      const windowId = tab?.windowId ?? switcher.currentWindow();
      if (windowId == null) return note(dir, "ignored: no window to act in");
      // Kept synchronous up to here: opening the menu is only allowed while the key press is being handled.
      if (switcher.menuOpen(windowId) || settings.get("walk", "mode") === "select") {
        switcher.step(windowId, tab, dir, relayed);
        note(dir, "moved the highlight in the tree menu");
      } else walk(windowId, dir);
    };
    api.commands?.onCommand.addListener(onCommand);
    const offPressed = bus.on("shortcut:pressed", ({ name, tab }) => onCommand(name, tab, true));

    return {
      exports: {},
      teardown: () => {
        bus.off("settings:changed", onSetting);
        offPressed();
        api.commands?.onCommand.removeListener(onCommand);
      },
    };
  },
};
