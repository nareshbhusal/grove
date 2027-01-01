// Grove's own shortcuts, as the pages meet them (which keys those are, modules/shortcuts.js says).
//
// 1. A page is not shown them. One that handles the arrow keys itself, without looking whether Alt is held, cancels
//    Alt+Up and Alt+Down, and Firefox then never runs the shortcut. Nothing else is done with them: they are not
//    cancelled, so Firefox still gets them.
// 2. The right Alt key. Many keyboard layouts make it AltGr, which Firefox does not count as Alt, so no shortcut
//    fires for it. With "either Alt" on, a bound combination pressed with AltGr is taken here and the background is
//    asked to do what the shortcut does. In a field, a press that types a character of its own (AltGr+O for "ó" on
//    some layouts) is left to type it.
//
// Grove's own pages load this file too, for the second part only.

(() => {
  "use strict";
  const b = globalThis.browser;
  if (globalThis.groveShield || !b?.runtime?.sendMessage || !b.runtime.onMessage || typeof location === "undefined") return;
  globalThis.groveShield = true;
  const own = location.protocol === "moz-extension:";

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
  let either = false;
  const take = (told) => {
    if (!Array.isArray(told?.keys)) return false; // not an answer: keep what there is
    bound = told.keys.map((k) => ({ ...parse(k.keys), name: k.name })).filter((k) => k.key);
    either = told.either === true;
    return true;
  };
  // A tab that is already open when Grove starts (Firefox starting, the add-on installed or updated) asks before
  // there is anyone to answer. So: ask again until there is, and again when you come back to the page.
  const WAITS = [300, 1000, 3000, 10_000, 30_000];
  function ask(tries = 0) {
    const again = () => {
      if (tries < WAITS.length) setTimeout(() => ask(tries + 1), WAITS[tries]);
    };
    b.runtime.sendMessage({ type: "shortcuts:list" }).then((told) => take(told) || again(), again);
  }
  ask();
  const back = (e) => {
    if (e.type === "pageshow" || e.target === window) ask(WAITS.length); // once
  };
  window.addEventListener("focus", back, true);
  window.addEventListener("pageshow", back, true);
  b.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "shortcuts:are") take(msg);
    return undefined;
  });

  const find = (e, alt) =>
    bound.find((k) => k.alt === alt && k.ctrl === e.ctrlKey && k.shift === e.shiftKey && k.meta === e.metaKey && isKey(k.key, e));

  // Whether the press puts something in a field that is not just the key's own character.
  function types(name, e) {
    if (e.key === "Dead") return true;
    if ([...e.key].length !== 1) return false;
    if (/^[A-Z]$/.test(name)) return e.key.toUpperCase() !== name;
    if (/^[0-9]$/.test(name)) return e.key !== name;
    if (name === "Space") return e.key !== " ";
    return !{ Comma: [",", "<"], Period: [".", ">"] }[name]?.includes(e.key);
  }
  const isField = (el) =>
    !!el && (el.isContentEditable || el.localName === "textarea" || (el.localName === "input" && !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(el.type)));

  // Keys that were Grove's when they went down, until they are let go: Alt is often released first, and a space
  // bar coming up alone is a click on a button, or pause, to a page.
  const taken = new Set();

  function onKey(e) {
    if (!e.isTrusted) return;
    if (taken.has(e.code) && e.type !== "keydown") {
      // Only the release is cancelled: cancelling a keypress would keep the shortcut from Firefox.
      if (e.type === "keyup") e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "keyup") taken.delete(e.code);
      return;
    }
    if (either && e.getModifierState?.("AltGraph")) {
      if (e.type !== "keydown") return;
      const at = e.composedPath?.()[0] ?? e.target;
      if (at?.closest?.("[data-records-keys]")) return; // the settings page is listening for a new shortcut
      const hit = find(e, true);
      // Firefox opens and shuts the sidebar only for its own shortcut: that one cannot be passed on.
      if (!hit || hit.name === "_execute_sidebar_action" || (isField(at) && types(hit.key, e))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      taken.add(e.code);
      // A held key goes on walking; it does not open and shut things over and over.
      if (!e.repeat || hit.name.startsWith("walk-")) b.runtime.sendMessage({ type: "shortcuts:press", name: hit.name }).catch(() => {});
      return;
    }
    if (own) return;
    if ((e.altKey || e.ctrlKey || e.metaKey) && find(e, e.altKey)) {
      e.stopImmediatePropagation();
      if (e.type === "keydown") taken.add(e.code);
    } else if (e.type === "keydown") taken.delete(e.code); // the same key, on its own now
  }
  for (const type of ["keydown", "keypress", "keyup"]) window.addEventListener(type, onKey, true);
})();
