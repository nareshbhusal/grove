// The tree menu (switcher/menu-view.js) laid over the sidebar. The background opens and closes it (the shortcut),
// and passes on the keys pressed on the web page while it is up; keys pressed here go to it directly.

import { createTreeMenu } from "../../switcher/menu-view.js";
import { cmd } from "./client.js";

export function createTreeMenuHost({ root, getState, getWindowId }) {
  let menu = null;
  const quiet = (name, args) => cmd(name, args).catch(() => {});
  const windowId = () => getWindowId();

  function show() {
    if (menu?.isOpen()) return;
    menu ??= createTreeMenu({ root, windowId: windowId(), getState, onClose: hide });
    menu.open();
    quiet("switcher:capture", { windowId: windowId(), on: true });
  }
  function hide() {
    if (!menu?.isOpen()) return;
    menu.close();
    quiet("switcher:capture", { windowId: windowId(), on: false });
  }

  window.addEventListener("keydown", (e) => {
    if (!menu?.isOpen() || e.isComposing || e.altKey || e.metaKey) return;
    const typed = e.target instanceof HTMLInputElement;
    const used = menu.key(e.key, { ctrl: e.ctrlKey, shift: e.shiftKey }, { typed, repeat: e.repeat });
    if (e.ctrlKey && !used) return; // Firefox's own
    if (used) e.preventDefault();
    e.stopImmediatePropagation(); // nothing under the menu may act on it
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
      else if (msg?.type === "menu-note" && menu?.isOpen()) menu.say(msg.text);
    },
    update: () => menu?.isOpen() && menu.update(),
  };
}
