// The tree menu in the sidebar: the sidebar itself with a keyboard cursor on it (sidebar-cursor.js), or the compact
// tree laid over it (switcher/menu-view.js), as the settings say. The background opens and closes it (the shortcut),
// and passes on the keys pressed on the web page while it is up; keys pressed here go to it directly.

import { createTreeMenu } from "../../switcher/menu-view.js";
import { createSidebarCursor } from "./sidebar-cursor.js";
import { walkDirOf } from "../../lib/walk.js";
import { onRelease } from "../../lib/space.js";
import { cmd } from "./client.js";

export function createTreeMenuHost({ root, bar, getState, getWindowId, search, marks, pmarks, tree, menu: contextMenu, look }) {
  let menu = null; // the one that is up, or was last
  let overlay = null;
  let cursor = null;
  const quiet = (name, args) => cmd(name, args).catch(() => {});
  const windowId = () => getWindowId();

  const space = onRelease((mods) => {
    if (menu?.isOpen()) menu.key(" ", { ctrl: false, shift: mods.shift });
  });

  function show() {
    if (menu?.isOpen()) return;
    menu = getState()?.settings?.switcher?.place === "overlay"
      ? (overlay ??= createTreeMenu({ root, windowId: windowId(), getState, onClose: hide }))
      : (cursor ??= createSidebarCursor({ bar, getState, getWindowId, search: search(), marks: marks(), pmarks: pmarks(), tree, menu: contextMenu, look, onClose: hide }));
    menu.open();
    quiet("switcher:capture", { windowId: windowId(), on: true });
  }
  function hide() {
    if (!menu?.isOpen()) return;
    space.drop();
    menu.close();
    quiet("switcher:capture", { windowId: windowId(), on: false });
  }

  window.addEventListener("keydown", (e) => {
    if (!menu?.isOpen() || e.isComposing || menu.passes?.(e)) return;
    const typed = e.target instanceof HTMLInputElement;
    if (!typed && space.down(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const dir = walkDirOf(e, getState()?.settings?.walk?.keys);
    if (dir) {
      e.preventDefault();
      e.stopImmediatePropagation();
      menu.step(dir, "key");
      return;
    }
    if (e.altKey || e.metaKey) return;
    const used = menu.key(e.key, { ctrl: e.ctrlKey, shift: e.shiftKey }, { typed, repeat: e.repeat });
    if (e.ctrlKey && !used) return; // Firefox's own
    if (used) e.preventDefault();
    e.stopImmediatePropagation(); // nothing under the menu may act on it
  }, true);

  window.addEventListener("keyup", (e) => {
    if (!space.up(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // The background wants to know whether keys pressed now reach this page by themselves.
  const focus = (on) => () => {
    if (getWindowId() == null) return;
    quiet("switcher:focus", { windowId: windowId(), on });
    if (on && menu?.isOpen()) menu.say("");
  };
  window.addEventListener("focus", focus(true));
  window.addEventListener("blur", focus(false));

  return {
    message(msg) {
      if (msg?.type === "menu") msg.on ? show() : hide();
      else if (msg?.type === "menu-key" && menu?.isOpen()) menu.key(msg.key, { ctrl: msg.ctrl, shift: msg.shift });
      else if (msg?.type === "menu-step" && menu?.isOpen()) menu.step(msg.dir, "command");
      else if (msg?.type === "menu-note" && menu?.isOpen()) menu.say(msg.text);
    },
    update: () => menu?.isOpen() && menu.update(),
  };
}
