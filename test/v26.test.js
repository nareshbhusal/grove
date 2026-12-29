// 0.30: walk keys on the arrows and/or J K, and the keyboard cursor on the sidebar itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import { walkDirOf } from "../src/lib/walk.js";
import { press, findKey, findFrom, menuMatch } from "../src/lib/cursor.js";

const u = (name) => `https://${name}.test/`;

async function setup() {
  const t = await boot({ seed: ["a", "b", "c"].map((n, i) => ({ url: u(n), title: n, active: i === 0 })) });
  const keys = async () => Object.fromEntries((await t.browser.commands.getAll()).filter((c) => c.name.startsWith("walk")).map((c) => [c.name, c.shortcut]));
  const set = async (key, value) => {
    await t.run("settings:set", { module: "walk", key, value });
    await settle();
  };
  return { t, keys, set };
}

test("the arrows and J K are the walk keys; either pair can be had alone", async () => {
  const { keys, set } = await setup();
  const both = { "walk-up": "Alt+Up", "walk-down": "Alt+Down", "walk-up-jk": "Alt+K", "walk-down-jk": "Alt+J" };
  const arrows = { ...both, "walk-up-jk": "", "walk-down-jk": "" };
  assert.deepEqual(await keys(), both);
  await set("keys", "jk");
  assert.deepEqual(await keys(), { "walk-up": "", "walk-down": "", "walk-up-jk": "Alt+K", "walk-down-jk": "Alt+J" });
  await set("enabled", false);
  assert.deepEqual(Object.values(await keys()), ["", "", "", ""], "switched off, the page has its keys back");
  await set("enabled", true);
  await set("keys", "arrows");
  assert.deepEqual(await keys(), arrows);
});

test("a shortcut you chose yourself stays when the pairs are not touched", async () => {
  const { t, keys, set } = await setup();
  await t.browser.commands.update({ name: "walk-up", shortcut: "Alt+PageUp" });
  await set("skipUnloaded", false);
  assert.equal((await keys())["walk-up"], "Alt+PageUp");
});

test("the second pair walks like the first", async () => {
  const { t, set } = await setup();
  await set("keys", "both");
  await t.sim.E.command.dispatch("walk-down-jk", t.tabByUrl(u("a")));
  await settle();
  assert.equal((await t.browser.tabs.query({ active: true }))[0].url, u("b"));
});

test("which way a key pressed in a menu walks", () => {
  const key = (k, more = {}) => ({ key: k, altKey: true, ...more });
  assert.equal(walkDirOf(key("ArrowUp")), -1);
  assert.equal(walkDirOf(key("j")), 0, "arrows only, unless asked");
  assert.equal(walkDirOf(key("j"), "both"), 1);
  assert.equal(walkDirOf(key("ArrowDown"), "both"), 1);
  assert.equal(walkDirOf(key("k"), "jk"), -1);
  assert.equal(walkDirOf(key("ArrowUp"), "jk"), 0);
  assert.equal(walkDirOf(key("ArrowUp", { shiftKey: true })), 0);
  assert.equal(walkDirOf({ key: "ArrowUp" }), 0);
});

const row = (key, level, expanded = null, more = {}) => ({ key, level, expanded, group: "tree", type: "tab", ...more });
const rows = [
  row("head", 0, true, { group: "own", type: "head" }),
  row("mark:x", 1, null, { group: "own", type: "mark" }),
  row("row:a", 1, true),
  row("row:a1", 2),
  row("row:F", 1, false, { type: "folder" }),
];
function type(at, ...keys) {
  let pending = "";
  let res;
  for (const k of keys) {
    const [name, mods] = Array.isArray(k) ? k : [k, {}];
    res = press(rows, at, name, { ...mods, pending });
    ({ pending } = res);
    at = res.at;
  }
  return res;
}

test("the sidebar cursor: one list from the bookmarks down through the tree", () => {
  assert.equal(type(2, "k").at, 1, "up from the first tab into the panel's bookmarks");
  assert.equal(type(4, "j").at, 0, "round to the top");
  assert.equal(type(3, "g", "g").at, 0);
  assert.equal(type(0, "G").at, 4);
  assert.deepEqual(type(2, "Tab").action, { do: "fold" });
  assert.deepEqual(type(4, "Tab").action, { do: "unfold" });
  assert.deepEqual(type(4, ["Tab", { shift: true }]).action, { do: "unfoldAll" });
  assert.equal(type(3, "Tab").action, null);
  assert.equal(type(3, "Tab").used, true, "Tab stays with the cursor");
  assert.equal(type(3, "h").at, 2, "to the row it is under");
  assert.equal(type(1, "h").at, 0, "a bookmark, to the section's header");
  assert.deepEqual(type(2, "h").action, { do: "fold" });
  assert.equal(type(2, "l").at, 3);
  assert.deepEqual(type(2, "g", "t").action, { do: "panel", by: 1 });
  assert.deepEqual(type(2, "g", "s").action, { do: "panel", by: -1 });
  assert.deepEqual(type(2, "Enter").action, { do: "activate" });
  assert.deepEqual(type(3, "x").action, { do: "kill" });
  assert.equal(press(rows, 2, "j", { filtering: true }).used, false, "typed into the search box");
  assert.deepEqual(press(rows, 2, "Backspace", { filtering: true, empty: true }).action, { do: "unfilter" });
  assert.equal(press(rows, 2, "j", { alt: true }).used, false);
});

test("folding with everything under it", async () => {
  const { t } = await setup();
  const id = (n) => t.nodeByUrl(u(n));
  await t.run("tree:move", { id: id("b"), parentId: id("a"), index: 0 });
  await t.run("tree:move", { id: id("c"), parentId: id("b"), index: 0 });
  const folded = () => ["a", "b", "c"].map((n) => !!t.m.tree.get(id(n)).collapsed);
  await t.run("tree:toggle", { id: id("a"), value: true, deep: true });
  await settle();
  assert.deepEqual(folded(), [true, true, false]);
  await t.run("tree:toggle", { id: id("a"), value: false, deep: true });
  await settle();
  assert.deepEqual(folded(), [false, false, false]);
});

test("the sidebar cursor: selecting, jumping branches, fold keys, looking in and out", () => {
  // Shift with an arrow (or J, K) selects, without wrapping and without crossing into the other list
  assert.deepEqual(type(2, ["ArrowDown", { shift: true }]).action, { do: "extend" });
  assert.equal(type(2, ["ArrowDown", { shift: true }]).at, 3);
  assert.equal(type(2, "J").at, 3);
  assert.equal(type(2, "K").at, 2, "a tab is not selected together with a bookmark");
  assert.equal(type(4, ["ArrowDown", { shift: true }]).at, 4);
  assert.deepEqual(type(2, "v").action, { do: "mark" });
  assert.deepEqual(type(2, "V").action, { do: "visual" });
  // { and } : the branch or folder before and after
  assert.equal(type(2, "}").at, 4);
  assert.equal(type(4, "{").at, 2);
  assert.equal(type(4, "}").at, 4, "the end of the list");
  assert.equal(type(0, "{").at, 0);
  // z folds; on a row with nothing under it, zc closes what it is in
  assert.deepEqual(type(2, "z", "a").action, { do: "toggle" });
  assert.deepEqual(type(2, "z", "M").action, { do: "foldEvery" });
  assert.deepEqual(type(4, "z", "R").action, { do: "unfoldEvery" });
  assert.deepEqual([type(3, "z", "c").at, type(3, "z", "c").action], [2, { do: "fold" }]);
  assert.equal(type(3, "z", "a").action, null);
  assert.deepEqual(type(2, "H").action, { do: "context" });
  assert.deepEqual(type(4, "L").action, { do: "zoom" });
  assert.deepEqual(type(2, " ").action, { do: "activate" });
  assert.deepEqual(type(2, "a").action, { do: "menu" });
  assert.deepEqual(type(2, ["F10", { shift: true }]).action, { do: "menu" });
  assert.equal(type(2, "m").used, false, "left free for marks");
  assert.deepEqual(type(2, "/").action, { do: "find" });
  assert.deepEqual(type(2, "N").action, { do: "next", by: -1 });
  assert.deepEqual(type(2, ["s", { ctrl: true }]).action, { do: "next", by: 1, ask: true });
  assert.deepEqual(type(2, "f").action, { do: "filter" });
  assert.deepEqual(type(2, "?").action, { do: "hints" });
  assert.deepEqual(type(2, "Escape").action, { do: "close" });
  assert.deepEqual(type(2, "q").action, { do: "quit" });
  assert.equal(press(rows, 2, " ", { filtering: true }).used, false, "a space in the filter");
});

test("typing a / search, and going round its matches", () => {
  assert.equal(findKey("ab", "c").text, "abc");
  assert.equal(findKey("ab", " ").text, "ab ");
  assert.equal(findKey("ab", "Backspace").text, "a");
  assert.equal(findKey("", "Backspace").do, "cancel");
  assert.equal(findKey("ab", "Enter").do, "confirm");
  assert.equal(findKey("ab", "Escape").do, "cancel");
  assert.equal(findKey("ab", "g", { ctrl: true }).do, "cancel");
  assert.equal(findKey("ab", "s", { ctrl: true }).do, "next");
  assert.equal(findKey("ab", "r", { ctrl: true }).do, "prev");
  assert.equal(findKey("ab", "u", { ctrl: true }).text, "");
  assert.equal(findKey("ab", "j").text, "abj", "letters are text here, not movements");
  assert.equal(findKey("ab", "Shift").used, false);

  const hits = [false, true, false, true];
  assert.equal(findFrom(hits, 1, 1, true), 1, "the row you are on counts while typing");
  assert.equal(findFrom(hits, 1, 1), 3);
  assert.equal(findFrom(hits, 3, 1), 1, "wraps");
  assert.equal(findFrom(hits, 1, -1), 3);
  assert.equal(findFrom(hits, -1, 1), 1);
  assert.equal(findFrom([false], 0, 1), -1);
});

test("the right-click menu, narrowed by typing", () => {
  assert.ok(menuMatch("Bookmark tab and children…", ""));
  assert.ok(menuMatch("Bookmark tab and children…", "child book"));
  assert.ok(menuMatch("Move to “Work”", "WORK mo"));
  assert.ok(menuMatch("Déplacer", "depl"));
  assert.equal(menuMatch("Close tab", "unload"), 0);
  assert.equal(menuMatch("Rename…", "ren"), 2);
  assert.equal(menuMatch("Unload tab and children (4)", "ren"), 1, "in the middle of a word counts for less");
  assert.equal(menuMatch("Unload 2 tabs", "load"), 1);
});

test("a tab with tabs under it can be bookmarked by itself", async () => {
  const t = await boot({ seed: ["a", "b"].map((n, i) => ({ url: u(n), title: n, active: i === 0 })) });
  const id = (n) => t.nodeByUrl(u(n));
  await t.run("tree:move", { id: id("b"), parentId: id("a"), index: 0 });
  await settle();
  const items = await t.run("ui:menu", { id: id("a") });
  const one = items.find((i) => i.label === "Bookmark tab…");
  assert.ok(one && items.some((i) => i.label === "Bookmark tab and children…"));
  assert.equal((await t.run("bookmarks:save", one.args)).saved, 1);
  assert.equal((await t.run("ui:menu", { id: id("b") })).filter((i) => i.label?.startsWith("Bookmark tab")).length, 1);
});
