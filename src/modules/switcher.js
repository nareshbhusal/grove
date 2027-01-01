// switcher: the background half of the tree menu (src/switcher/). The menu draws from the same state the sidebar
// gets; this decides where the shortcut opens it, goes to the chosen tab, and, for the menu in the sidebar, passes
// keys on from the page.
//
//   shortcut "tree-menu" (manifest, Alt+Shift+Space; changeable in Settings -> Shortcuts)
//   setting  switcher.place  "popup" (the toolbar drop-down) | "sidebar" (a cursor on it) | "overlay" (a tree over it)
//   commands switcher:open { id, windowId }     go to a tab, wherever it is
//            switcher:kill { id | ids, windowId }  close tabs from the menu (which stays open)
//            switcher:hold { windowId }         the menu is about to change the active tab itself: stay open
//            switcher:capture { windowId, on }  the sidebar's menu opened or closed
//   page     { type: "menu:key", key, ctrl, shift } -> { keep }     { type: "menu:leave" }
//
// Why keys come from the page: Firefox does not reliably give a sidebar the keyboard when a shortcut opens it
// (bugzilla 1502713), so while the menu is up, the page you are on passes its keys to it (content/menukeys.js).
// Pages extensions cannot run on (about:…, add-on pages) cannot do that, and nothing else moves the keyboard into
// the sidebar (tried in Firefox 162: sidebarAction.open, close and open, toggle, setPanel with autofocus, focus()
// from the page, a popup closing), so there the drop-down opens instead, and says why.

import { LOCAL_FILES_HOW } from "../lib/file-access.js";

const CAPTURABLE = /^(https?|file):/i;
const NO_SCRIPTS = /^https?:\/\/(addons|accounts)(-dev)?\.(mozilla\.org|firefox\.com)\//i;

export const forwards = (url) => CAPTURABLE.test(url ?? "") && !NO_SCRIPTS.test(url);

export default {
  name: "switcher",
  deps: ["tree", "tabs", "settings", "bridge"],

  async setup({ api, bus, commands, log, modules }) {
    const { tree, tabs, settings, bridge } = modules;

    settings.register("switcher", {
      hints: { type: "boolean", label: "Show the key hints under the tree menu (? in the menu switches this)", default: true },
      place: {
        type: "select",
        label: "The tree menu's shortcut (see Shortcuts) opens",
        default: "popup",
        options: [["popup", "a drop-down from the toolbar"], ["sidebar", "a keyboard cursor on the sidebar as it is"], ["overlay", "a compact tree over the sidebar"]],
      },
    });

    // The tab may be in another panel, or outside the folder that is open, and so hidden. It is shown first and
    // then selected; the tabs module follows it to its panel. (Switching the panel first would land on that
    // panel's last tab on the way.)
    commands.register("switcher:open", async ({ id, windowId = null }) => {
      const node = tree.get(id);
      if (!node || node.type !== "tab") return false;
      const tabId = tabs.tabIdOf(id);
      if (tabId != null) {
        const tab = await api.tabs.get(tabId).catch(() => null);
        if (tab?.hidden) await api.tabs.show(tabId);
      }
      return commands.run("tab:activate", { id, windowId });
    });

    // ---- the sidebar's menu ------------------------------------------------

    const menus = new Map(); // windowId -> { tabId (the page passing keys on), killedAt }
    const wanted = new Map(); // windowId -> { surface, steps, until }: a menu to open when its page connects
    const focused = new Set(); // windows whose sidebar has the keyboard
    const insteadOfSidebar = new Map(); // windowId -> until: the drop-down is standing in for the sidebar

    const tell = (tabId, on) => (tabId == null ? Promise.resolve(false) : api.tabs.sendMessage(tabId, { type: "menu:capture", on }).then(() => true, () => false));
    const activeTab = async (windowId) => (await api.tabs.query({ windowId, active: true }).catch(() => []))[0] ?? null;

    async function capture(windowId) {
      const menu = menus.get(windowId) ?? {};
      menus.set(windowId, menu);
      const tab = await activeTab(windowId);
      if (menus.get(windowId) !== menu) return false; // closed while asking
      if (menu.tabId != null && menu.tabId !== tab?.id) await tell(menu.tabId, false);
      menu.tabId = tab?.id ?? null;
      const ok = await tell(menu.tabId, true);
      const why = /^file:/i.test(tab?.url ?? "")
        ? `Firefox keeps Grove off local files until you allow it (${LOCAL_FILES_HOW}, then reload). Or click here to use the menu.`
        : "This page keeps the keys to itself. Click here to use the menu.";
      bridge.post(windowId, "sidebar", { type: "menu-note", text: ok || focused.has(windowId) ? "" : why });
      return ok;
    }

    function release(windowId) {
      const menu = menus.get(windowId);
      menus.delete(windowId);
      if (menu) tell(menu.tabId, false);
    }

    const dismiss = (windowId) => {
      bridge.post(windowId, "sidebar", { type: "menu", on: false });
      release(windowId);
    };

    commands.register("switcher:capture", ({ windowId, on }) => (on ? capture(windowId) : release(windowId)));
    commands.register("switcher:focus", ({ windowId, on }) => {
      if (on) focused.add(windowId);
      else focused.delete(windowId);
    });
    // Closing or unloading the tab you are on moves you to another: said beforehand, the menu stays for that.
    const hold = (windowId) => {
      const menu = menus.get(windowId);
      if (menu) menu.killedAt = Date.now();
    };
    commands.register("switcher:hold", ({ windowId }) => hold(windowId));
    commands.register("switcher:kill", async ({ id, ids, windowId }) => {
      hold(windowId);
      return ids ? commands.run("tab:closeMany", { ids }) : commands.run("tab:close", { id, mode: "self" });
    });

    // A menu asked for before its page was there: tell it when it connects.
    bus.on("ui:connected", ({ windowId, surface }) => {
      if (surface === "popup" && (insteadOfSidebar.get(windowId) ?? 0) > Date.now()) {
        insteadOfSidebar.delete(windowId);
        bridge.post(windowId, "popup", { type: "menu-note", text: "Firefox keeps the keyboard from the sidebar on this page, so here is the drop-down." });
      }
      const want = wanted.get(windowId);
      if (!want || want.surface !== surface || want.until < Date.now()) return;
      wanted.delete(windowId);
      if (surface === "sidebar") bridge.post(windowId, "sidebar", { type: "menu", on: true });
      for (const dir of want.steps) bridge.post(windowId, surface, { type: "menu-step", dir });
    });
    bus.on("ui:disconnected", ({ windowId, surface }) => {
      if (surface !== "sidebar") return;
      focused.delete(windowId);
      release(windowId);
    });

    const onActivated = ({ tabId, windowId }) => {
      shown.set(windowId, { id: tabId, windowId });
      refresh(tabId);
      const menu = menus.get(windowId);
      if (!menu || menu.tabId === tabId) return;
      if (Date.now() - (menu.killedAt ?? 0) < 1000) capture(windowId);
      else dismiss(windowId); // you went somewhere else: the menu is done
    };

    const onMessage = (msg, sender) => {
      if (msg?.type !== "menu:key" && msg?.type !== "menu:leave") return undefined;
      const windowId = sender?.tab?.windowId;
      const menu = menus.get(windowId);
      if (!menu || menu.tabId !== sender.tab.id) return Promise.resolve({ keep: false });
      if (msg.type === "menu:leave") {
        dismiss(windowId);
        return Promise.resolve({ keep: false });
      }
      const keep = bridge.post(windowId, "sidebar", { type: "menu-key", key: msg.key, ctrl: !!msg.ctrl, shift: !!msg.shift });
      if (!keep) release(windowId);
      return Promise.resolve({ keep });
    };

    // ---- the shortcut ------------------------------------------------------
    // Firefox only lets a drop-down or the sidebar be opened while it is still handling the key press, so nothing
    // here may wait: what is needed about windows and tabs is kept at hand.

    const shown = new Map(); // windowId -> its active tab, as last seen
    let lastWindow = null;
    const refresh = (tabId) => api.tabs.get(tabId).then((tab) => { if (tab.active) shown.set(tab.windowId, tab); }, () => {});
    const onUpdated = (tabId, change, tab) => { if (tab?.active && change.url) shown.set(tab.windowId, tab); };
    const onFocus = (windowId) => { if (windowId !== (api.windows.WINDOW_ID_NONE ?? -1)) lastWindow = windowId; };

    const dropdown = () => {
      try {
        Promise.resolve(api.browserAction?.openPopup()).catch((err) => log.warn("could not open the tree menu", err));
      } catch (err) {
        log.warn("could not open the tree menu", err);
      }
    };

    const menuOpen = (windowId) => bridge.hasSurface(windowId, "popup") || (menus.has(windowId) && bridge.hasSurface(windowId, "sidebar"));

    const expect = (windowId, surface, dir) => {
      const before = wanted.get(windowId);
      const steps = before?.surface === surface && before.until > Date.now() ? before.steps : [];
      if (dir) steps.push(dir);
      wanted.set(windowId, { surface, steps, until: Date.now() + 5000 });
    };

    // Open the menu where the settings say (dir: and move it one tab). Must stay synchronous: see above.
    // relayed: the key was pressed with AltGr and passed on by a page, and Firefox does not let that open a sidebar.
    function openMenu(windowId, tab, dir = 0, relayed = false) {
      const toPopup = () => {
        if (dir) expect(windowId, "popup", dir);
        dropdown();
      };
      if (settings.get("switcher", "place") === "popup" || windowId == null) return toPopup();
      const page = tab ?? shown.get(windowId);
      if (!forwards(page?.url) && !focused.has(windowId)) {
        insteadOfSidebar.set(windowId, Date.now() + 5000);
        return toPopup();
      }
      const open = bridge.hasSurface(windowId, "sidebar");
      if (!open && relayed) return toPopup();
      if (!open) expect(windowId, "sidebar", dir);
      if (!menus.has(windowId)) menus.set(windowId, {});
      // Also when it is open already: asking again is the one way to move the keyboard into it, where Firefox agrees.
      if (!relayed) {
        try {
          Promise.resolve(api.sidebarAction?.open()).catch((err) => log.warn("could not open the sidebar", err));
        } catch (err) {
          log.warn("could not open the sidebar", err);
        }
      }
      if (open) {
        bridge.post(windowId, "sidebar", { type: "menu", on: true });
        if (dir) bridge.post(windowId, "sidebar", { type: "menu-step", dir });
      }
      return undefined;
    }

    // Alt+PageUp / PageDown: move in the menu, opening it first if it is not up.
    function step(windowId, tab, dir, relayed = false) {
      for (const surface of ["popup", "sidebar"]) {
        if (surface === "sidebar" && !menus.has(windowId)) continue;
        if (bridge.post(windowId, surface, { type: "menu-step", dir })) return undefined;
      }
      return openMenu(windowId, tab, dir, relayed);
    }

    const onCommand = (name, tab, relayed = false) => {
      if (name !== "tree-menu") return undefined;
      const windowId = tab?.windowId ?? lastWindow;
      // the shortcut again closes the sidebar's
      if (windowId != null && menus.has(windowId) && bridge.hasSurface(windowId, "sidebar")) return dismiss(windowId);
      return openMenu(windowId, tab, 0, relayed);
    };

    api.commands?.onCommand.addListener(onCommand);
    const offPressed = bus.on("shortcut:pressed", ({ name, tab }) => onCommand(name, tab, true));
    api.tabs.onActivated.addListener(onActivated);
    api.tabs.onUpdated.addListener(onUpdated);
    api.windows.onFocusChanged?.addListener(onFocus);
    api.runtime.onMessage.addListener(onMessage);
    lastWindow = (await api.windows.getLastFocused().catch(() => null))?.id ?? null;
    for (const tab of await api.tabs.query({ active: true }).catch(() => [])) shown.set(tab.windowId, tab);

    return {
      exports: { menuOpen, step, currentWindow: () => lastWindow },
      teardown() {
        api.commands?.onCommand.removeListener(onCommand);
        offPressed();
        api.tabs.onActivated.removeListener(onActivated);
        api.tabs.onUpdated.removeListener(onUpdated);
        api.windows.onFocusChanged?.removeListener(onFocus);
        api.runtime.onMessage.removeListener(onMessage);
      },
    };
  },
};
