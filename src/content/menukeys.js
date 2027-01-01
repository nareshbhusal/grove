// While the tree menu is up in the sidebar, the keys you press on the page belong to it (modules/switcher.js:
// Firefox does not reliably move the keyboard into a sidebar). Only shield.js (Grove's own shortcuts) comes before this content script, so that
// nothing on the page, and not the vim keys either, sees a key the menu takes.
//
// It lets go when the menu closes, when you click the page, and by itself after a minute without a key.

(() => {
  "use strict";
  const b = globalThis.browser;
  if (globalThis.groveMenuKeys || !b?.runtime?.onMessage || typeof location === "undefined" || location.protocol === "moz-extension:") return;
  globalThis.groveMenuKeys = true;

  const IDLE_MS = 60_000;
  let on = false;
  let idle = null;
  const taken = new Set();
  let held = null; // a space bar that is down: sent when it is let go (see lib/space.js for why)

  function send(press) {
    b.runtime.sendMessage({ type: "menu:key", ...press })
      .then((r) => { if (r && !r.keep) set(false); }, () => set(false));
  }
  function flush() {
    const press = held;
    held = null;
    if (press) send(press);
  }

  function set(next) {
    on = next;
    if (!on) held = null;
    clearTimeout(idle);
    if (on) idle = setTimeout(() => leave(), IDLE_MS);
  }
  function leave() {
    if (!on) return;
    set(false);
    b.runtime.sendMessage({ type: "menu:leave" }).catch(() => {});
  }

  b.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "menu:capture") return undefined;
    set(!!msg.on);
    return Promise.resolve(true);
  });

  const swallow = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  window.addEventListener("keydown", (e) => {
    if (!on || !e.isTrusted || e.isComposing) return;
    if (e.altKey || e.metaKey) return; // the browser's and the desktop's own
    // Of the Ctrl keys, only the ones the menu has a use for.
    if (e.ctrlKey && !["j", "k", "n", "p", "d", "u", "r", "s", "g", "h", "[", "Enter"].includes(e.key)) return;
    if (["Shift", "Control", "CapsLock", "AltGraph"].includes(e.key)) return;
    swallow(e);
    taken.add(e.code);
    set(true);
    const press = { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey };
    if (e.key === " " && !e.ctrlKey) {
      if (!e.repeat) {
        flush();
        held = press;
      }
      return;
    }
    flush();
    send(press);
  }, true);
  // The rest of a press that was taken must not reach the page either.
  window.addEventListener("keypress", (e) => { if (taken.has(e.code)) swallow(e); }, true);
  window.addEventListener("keyup", (e) => {
    if (!taken.delete(e.code)) return;
    swallow(e);
    if (e.code === "Space") flush();
  }, true);
  // Clicking the page is going back to it.
  window.addEventListener("mousedown", (e) => { if (e.isTrusted) leave(); }, true);
})();
