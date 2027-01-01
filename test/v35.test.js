// 0.35: the search box starts with what is selected, "gs keyword" may end the line, and the right Alt key counts.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { boot, settle } from "./helpers.js";
import { interpret, offers, complete, wantsPages, withKeyword } from "../src/lib/websearch.js";
import { comboFrom } from "../src/lib/shortcuts.js";
import { onRelease } from "../src/lib/space.js";

const u = (n) => `https://${n}.test/`;
const ENGINES = [
  { id: "w", name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" },
  { id: "y", name: "YouTube", keyword: "@youtube", url: "https://tube.test/?q=%s" },
];

test("gs keyword at the end of the line picks the engine", () => {
  const read = (text, opts) => interpret(text, ENGINES, "", opts);
  assert.equal(read("red panda gs wk").url, "https://wiki.test/?q=red%20panda");
  assert.equal(read("cats gs youtube ").url, "https://tube.test/?q=cats", "the @ does not count");
  assert.equal(read("gs cats gs wk").url, "https://wiki.test/?q=cats");
  assert.equal(read("gs youtube cats gs wk").engine.id, "y", "the one at the start wins");
  assert.equal(read("wk cats gs youtube").engine.id, "y", "but a bare first word gives way");
  assert.equal(read("samsung gs 22").query, "samsung gs 22", "no such engine: the words as they are");
  assert.equal(read("red panda wk").kind, "default", "never without gs");
  assert.equal(read("red panda gs wk", { atEnd: false }).query, "red panda gs wk");
});

test("the keyword at the end is offered, completed and replaced like the one at the start", () => {
  assert.deepEqual(offers("cats gs ", ENGINES).map((e) => e.id), ["w", "y"]);
  assert.deepEqual(offers("cats gs yo", ENGINES).map((e) => e.id), ["y"]);
  assert.deepEqual(offers("cats gs yo", ENGINES, { atEnd: false }), []);
  assert.equal(complete("cats gs yout", ENGINES), "cats gs @youtube ");
  assert.equal(complete("cats yout", ENGINES), "cats yout");
  assert.equal(withKeyword("cats gs yo", "@youtube"), "cats gs @youtube ");
  assert.equal(withKeyword("gs yo", "@youtube"), "gs @youtube ");
  assert.equal(withKeyword("yo", "@youtube"), "@youtube ");
  assert.equal(wantsPages("cats gs wk", ENGINES), false);
  assert.equal(wantsPages("cats gs ", ENGINES), false);
  assert.equal(wantsPages("samsung gs 22", ENGINES), true);
  assert.equal(wantsPages("cats gs wk", ENGINES, { atEnd: false }), true);
});

test("the search box is given the selected text, on one line", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  const id = t.tabByUrl(u("a")).id;
  const get = () => t.run("quicksearch:selection", { windowId: t.winId });
  assert.equal(await get(), "");
  t.sim.selections.set(id, ["●●●●●●", "  two\nlines  of it "]); // a password, as Firefox reports it; the second frame has the text
  assert.equal(await get(), "two lines of it");
  assert.equal(t.sim.injected.at(-1)[1].allFrames, true);
  t.sim.noScripts.add(id); // about: pages and the like
  assert.equal(await get(), "");
});

test("a shortcut pressed with AltGr does what the shortcut does, unless that is switched off", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }, { url: u("b"), title: "b" }] });
  const from = () => t.tabByUrl(u("a")).id;
  const told = () => t.sim.fromPage(from(), { type: "shortcuts:list" });
  assert.equal((await told()).either, true);
  assert.ok((await told()).keys.some((k) => k.name === "walk-down-jk" && k.keys === "Alt+J"));
  t.sim.fromPage(from(), { type: "shortcuts:press", name: "walk-down-jk" });
  await settle();
  assert.equal(t.tabByUrl(u("b")).active, true);
  t.sim.fromPage(from(), { type: "shortcuts:press", name: "search-box" });
  await settle();
  assert.equal(t.sim.popupOpens, 1);
  await t.run("settings:set", { module: "shortcuts", key: "eitherAlt", value: false });
  await settle();
  assert.equal((await told()).either, false);
  t.sim.fromPage(from(), { type: "shortcuts:press", name: "search-box" });
  await settle();
  assert.equal(t.sim.popupOpens, 1);
});

// content/shield.js as a page runs it. press() -> what became of the key.
async function page({ protocol = "https:", either = true } = {}) {
  const listeners = {};
  const sent = [];
  const keys = [["_execute_sidebar_action", "Alt+Shift+G"], ["search-box", "Alt+O"], ["walk-down", "Alt+Down"], ["walk-down-jk", "Alt+J"], ["panel-next", "Alt+Shift+Period"]].map(([name, k]) => ({ name, keys: k }));
  const context = {
    navigator: { platform: "Linux x86_64" },
    location: { protocol },
    window: { addEventListener: (type, f) => { listeners[type] = f; } },
    browser: { runtime: { onMessage: { addListener() {} }, sendMessage: async (m) => (m.type === "shortcuts:list" ? { keys, either } : void sent.push(m.name)) } },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL("../src/content/shield.js", import.meta.url), "utf8"), context);
  await settle(10);
  const body = { localName: "body" };
  const press = (key, code, { altGr = true, type = "keydown", target = body, ...more } = {}) => {
    const out = { stopped: false, cancelled: false };
    listeners[type]({
      type, key, code, target, isTrusted: true, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, repeat: false,
      getModifierState: (m) => m === "AltGraph" && altGr,
      ...more,
      stopImmediatePropagation: () => { out.stopped = true; },
      preventDefault: () => { out.cancelled = true; },
    });
    return out;
  };
  return { press, sent };
}

test("AltGr with a bound key is taken and reported; other AltGr keys type as ever", async () => {
  const { press, sent } = await page();
  assert.deepEqual(press("j", "KeyJ"), { stopped: true, cancelled: true });
  assert.deepEqual(press("j", "KeyJ", { type: "keyup", altGr: false }), { stopped: true, cancelled: true }, "the release too");
  assert.deepEqual(press("ArrowDown", "ArrowDown"), { stopped: true, cancelled: true });
  assert.deepEqual(press("ó", "KeyO"), { stopped: true, cancelled: true }, "not in a field: still the shortcut");
  assert.deepEqual(press("ó", "KeyO", { target: { localName: "textarea" } }), { stopped: false, cancelled: false }, "in a field it types");
  assert.deepEqual(press("Dead", "KeyO", { target: { localName: "input", type: "text" } }), { stopped: false, cancelled: false });
  assert.deepEqual(press("j", "KeyJ", { target: { localName: "input", type: "text" } }), { stopped: true, cancelled: true });
  assert.deepEqual(press("@", "KeyQ"), { stopped: false, cancelled: false }, "not bound");
  assert.deepEqual(press("G", "KeyG", { shiftKey: true }), { stopped: false, cancelled: false }, "the sidebar's is Firefox's alone");
  assert.deepEqual(press("j", "KeyJ", { target: { localName: "button", closest: () => ({}) } }), { stopped: false, cancelled: false }, "a shortcut is being recorded");
  assert.deepEqual(sent, ["walk-down-jk", "walk-down", "search-box", "walk-down-jk"]);
  sent.length = 0;
  press("o", "KeyO", { repeat: true });
  press("j", "KeyJ", { repeat: true });
  assert.deepEqual(sent, ["walk-down-jk"], "a held key walks on, but does not reopen the box");
});

test("switched off, AltGr is left alone; in Grove's own pages nothing but AltGr is touched", async () => {
  const off = await page({ either: false });
  assert.deepEqual(off.press("j", "KeyJ"), { stopped: false, cancelled: false });
  const own = await page({ protocol: "moz-extension:" });
  assert.deepEqual(own.press("j", "KeyJ", { altGr: false, altKey: true }), { stopped: false, cancelled: false });
  assert.deepEqual(own.press("j", "KeyJ"), { stopped: true, cancelled: true });
  assert.deepEqual(off.sent, []);
  assert.deepEqual(own.sent, ["walk-down-jk"]);
});

test("AltGr cannot open the sidebar: with it closed the tree menu drops down instead", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  await t.run("settings:set", { module: "switcher", key: "place", value: "sidebar" });
  let opened = 0;
  t.browser.sidebarAction.open = async () => void opened++;
  t.sim.fromPage(t.tabByUrl(u("a")).id, { type: "shortcuts:press", name: "tree-menu" });
  await settle();
  assert.equal(opened, 0);
  assert.equal(t.sim.popupOpens, 1);
});

test("Grove's keys stay Grove's until let go, whichever is released first", async () => {
  const { press } = await page();
  const left = { altGr: false, altKey: true };
  assert.deepEqual(press("o", "KeyO", left), { stopped: true, cancelled: false }, "Firefox still gets it");
  assert.deepEqual(press("o", "KeyO", { ...left, type: "keypress" }), { stopped: true, cancelled: false });
  assert.deepEqual(press("o", "KeyO", { altGr: false, type: "keyup" }), { stopped: true, cancelled: true }, "Alt already up");
  assert.deepEqual(press("o", "KeyO", { altGr: false }), { stopped: false, cancelled: false }, "the key on its own is the page's");
  assert.deepEqual(press("o", "KeyO", { altGr: false, type: "keyup" }), { stopped: false, cancelled: false });
});

test("a tab open before Grove has started asks again, and is told when Grove is up", async () => {
  const listeners = {};
  const waits = [];
  let answer; // nothing yet: other listeners answer with undefined
  const context = {
    navigator: { platform: "Linux x86_64" },
    location: { protocol: "https:" },
    setTimeout: (f, ms) => waits.push({ f, ms }),
    window: { addEventListener: (type, f) => { listeners[type] = f; } },
    browser: { runtime: { onMessage: { addListener() {} }, sendMessage: async () => answer } },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL("../src/content/shield.js", import.meta.url), "utf8"), context);
  const stopped = () => {
    let out = false;
    listeners.keydown({ type: "keydown", key: " ", code: "Space", isTrusted: true, altKey: true, ctrlKey: false, shiftKey: false, metaKey: false, stopImmediatePropagation: () => { out = true; }, preventDefault() {} });
    return out;
  };
  await settle(10);
  assert.equal(stopped(), false);
  assert.equal(waits.length, 1, "asks again later");
  answer = { keys: [{ name: "tree-menu", keys: "Alt+Space" }], either: true };
  waits[0].f();
  await settle(10);
  assert.equal(stopped(), true);

  // and Grove says so itself once it is up
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  await settle();
  const id = t.tabByUrl(u("a")).id;
  assert.ok(t.sim.pageMessages.some(([to, m]) => to === id && m.type === "shortcuts:are" && m.keys.length));
});

test("a new shortcut can be recorded with AltGr", () => {
  assert.equal(comboFrom({ key: "ó", code: "KeyO", getModifierState: (m) => m === "AltGraph" }), "Alt+O");
});

// ---- the space bar in the tree menu --------------------------------------

test("space acts when it is let go, and keeps its place among the other keys", () => {
  const got = [];
  const space = onRelease((mods) => got.push(`space${mods.shift ? "+shift" : ""}`));
  const e = (key, more = {}) => ({ key, code: key === " " ? "Space" : "", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, ...more });
  assert.equal(space.down(e(" ")), true);
  assert.equal(space.down(e(" ", { repeat: true })), true, "held down: still one press");
  assert.deepEqual(got, []);
  assert.equal(space.up(e(" ")), true);
  assert.deepEqual(got, ["space"]);
  assert.equal(space.up(e(" ")), false);
  space.down(e(" ", { shiftKey: true }));
  assert.equal(space.down(e("Shift")), false);
  assert.deepEqual(got, ["space"], "a modifier is not the next key");
  assert.equal(space.down(e("f")), false);
  assert.deepEqual(got, ["space", "space+shift"], "typing on: the space goes first");
  assert.equal(space.up(e(" ")), false);
  assert.equal(space.down(e(" ", { ctrlKey: true })), false);
  space.down(e(" "));
  space.drop();
  assert.equal(space.up(e(" ")), false);
  assert.equal(got.length, 2);
});

test("on a web page the menu's space is sent on release, which the page never sees", async () => {
  const listeners = {};
  const sent = [];
  let told;
  const context = {
    location: { protocol: "https:" },
    setTimeout: () => 1,
    clearTimeout: () => {},
    window: { addEventListener: (type, f) => { listeners[type] = f; } },
    browser: { runtime: { onMessage: { addListener: (f) => { told = f; } }, sendMessage: async (m) => { sent.push(m.key); return { keep: m.key !== " " }; } } },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL("../src/content/menukeys.js", import.meta.url), "utf8"), context);
  told({ type: "menu:capture", on: true });
  const fire = (type, key, code) => {
    let stopped = false;
    listeners[type]({ key, code, isTrusted: true, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, preventDefault() {}, stopImmediatePropagation: () => { stopped = true; } });
    return stopped;
  };
  assert.equal(fire("keydown", " ", "Space"), true);
  assert.deepEqual(sent, [], "nothing happens while it is down");
  assert.equal(fire("keyup", " ", "Space"), true, "the page does not see it come up");
  assert.deepEqual(sent, [" "]);

  await settle(10);
  told({ type: "menu:capture", on: true });
  sent.length = 0;
  fire("keydown", " ", "Space");
  fire("keydown", "f", "KeyF");
  assert.deepEqual(sent, [" ", "f"], "in the order typed");
});
