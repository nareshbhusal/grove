// 0.33: pages are not shown the keys bound to Grove, so they cannot cancel them.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { boot, settle } from "./helpers.js";

const u = (n) => `https://${n}.test/`;
const SHIELD = readFileSync(new URL("../src/content/shield.js", import.meta.url), "utf8");

test("a page is told which keys are Grove's", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  const list = await t.sim.fromPage(t.tabByUrl(u("a")).id, { type: "shortcuts:list" });
  const keys = list.keys.map((k) => k.keys);
  for (const k of ["Alt+Up", "Alt+Down", "Alt+K", "Alt+J", "Alt+O", "Alt+Shift+Space"]) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes(""));
  await t.run("settings:set", { module: "walk", key: "keys", value: "jk" });
  await settle();
  assert.ok(!(await t.sim.fromPage(t.tabByUrl(u("a")).id, { type: "shortcuts:list" })).keys.some((k) => k.keys === "Alt+Up"), "a pair that is off is the page's again");
});

test("those keys go no further than Grove's script, uncancelled; all others reach the page", async () => {
  const listeners = {};
  let told;
  const context = {
    navigator: { platform: "Linux x86_64" },
    location: { protocol: "https:" },
    window: { addEventListener: (type, f, capture) => { assert.equal(capture, true); listeners[type] = f; } },
    browser: { runtime: { sendMessage: async () => ({ keys: ["Alt+Up", "Alt+K", "Alt+Shift+Period", "Alt+Shift+Space", "Alt+O"].map((keys) => ({ name: keys, keys })), either: true }), onMessage: { addListener: (f) => { told = f; } } } },
  };
  vm.createContext(context);
  vm.runInContext(SHIELD, context);
  await settle(10);
  const stopped = (key, code, more = {}) => {
    let out = false;
    listeners.keydown({ key, code, isTrusted: true, altKey: true, ctrlKey: false, shiftKey: false, metaKey: false, ...more, stopImmediatePropagation: () => { out = true; }, preventDefault: () => assert.fail("cancelled: Firefox would not get it") });
    return out;
  };
  assert.equal(stopped("ArrowUp", "ArrowUp"), true);
  assert.equal(stopped("k", "KeyK"), true);
  assert.equal(stopped("л", "KeyK"), true, "a layout without Latin letters");
  assert.equal(stopped("o", "KeyS"), true, "by the letter typed, not the key's place");
  assert.equal(stopped(">", "Period", { shiftKey: true }), true);
  assert.equal(stopped(" ", "Space", { shiftKey: true }), true);
  assert.equal(stopped("ArrowDown", "ArrowDown"), false, "not bound");
  assert.equal(stopped("ArrowUp", "ArrowUp", { altKey: false }), false, "arrows alone are the page's");
  assert.equal(stopped("ArrowUp", "ArrowUp", { shiftKey: true }), false);
  assert.equal(stopped("ArrowUp", "ArrowUp", { isTrusted: false }), false);
  told({ type: "shortcuts:are", keys: [{ name: "walk-down", keys: "Alt+Down" }] });
  assert.equal(stopped("ArrowUp", "ArrowUp"), false);
  assert.equal(stopped("ArrowDown", "ArrowDown"), true);
});
