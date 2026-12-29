// Grove's own shortcuts are kept from the page. A page that handles the arrow keys itself, without looking whether
// Alt is held, cancels Alt+Up and Alt+Down, and Firefox then never runs the shortcut. So the page is not shown the
// keys that are bound to Grove (whichever they are now: modules/shortcuts.js says). Nothing else is done with them:
// they are not cancelled, so Firefox still gets them.

(() => {
  "use strict";
  const b = globalThis.browser;
  if (globalThis.groveShield || !b?.runtime?.sendMessage || !b.runtime.onMessage || typeof location === "undefined" || location.protocol === "moz-extension:") return;
  globalThis.groveShield = true;

  const mac = /^Mac/.test(globalThis.navigator?.platform ?? "");
  const ARROWS = { Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };

  // "Alt+Shift+Period" -> which modifiers are held, and which key.
  function parse(shortcut) {
    const parts = String(shortcut).split("+");
    const key = parts.pop();
    const held = { alt: false, ctrl: false, shift: false, meta: false };
    for (const m of parts) {
      if (m === "Alt") held.alt = true;
      else if (m === "Shift") held.shift = true;
      else if (m === "MacCtrl") held.ctrl = true;
      else if (m === "Ctrl") held[mac ? "meta" : "ctrl"] = true;
      else if (m === "Command") held.meta = true;
    }
    return key ? { ...held, key } : null;
  }

  function isKey(name, e) {
    if (/^[A-Z]$/.test(name)) {
      // By the letter typed; by the key's place on layouts that do not type Latin letters.
      return /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() === name : e.code === `Key${name}`;
    }
    if (/^[0-9]$/.test(name)) return e.code === `Digit${name}`;
    if (name === "Space" || name === "Comma" || name === "Period") return e.code === name;
    return e.key === (ARROWS[name] ?? name);
  }

  let bound = [];
  const take = (list) => { bound = (Array.isArray(list) ? list : []).map(parse).filter(Boolean); };
  b.runtime.sendMessage({ type: "shortcuts:list" }).then(take, () => {});
  b.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "shortcuts:are") take(msg.list);
    return undefined;
  });

  const shield = (e) => {
    if (!e.isTrusted || !(e.altKey || e.ctrlKey || e.metaKey)) return;
    if (bound.some((k) => k.alt === e.altKey && k.ctrl === e.ctrlKey && k.shift === e.shiftKey && k.meta === e.metaKey && isKey(k.key, e))) e.stopImmediatePropagation();
  };
  for (const type of ["keydown", "keypress", "keyup"]) window.addEventListener(type, shield, true);
})();
