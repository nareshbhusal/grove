import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import { remember, recall } from "../src/lib/history.js";
import { interpret, offers, complete } from "../src/lib/websearch.js";
import { findKey, press } from "../src/lib/cursor.js";

const u = (n) => `https://${n}.test/`;
const ENGINES = [
  { id: "w", name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" },
  { id: "g", name: "GitHub", keyword: "gh", url: "https://hub.test/s?q=%s" },
  { id: "o", name: "Old Wiki", keyword: "wko", url: "https://old.test/?q=%s" },
];

test("earlier searches are gone through as in vim: by what you had typed", () => {
  let list = [];
  for (const q of ["kid", "gran", "kite", "kid"]) list = remember(list, q);
  assert.deepEqual(list, ["gran", "kite", "kid"], "once each, newest last");
  assert.equal(remember(list, ""), list);
  assert.equal(remember(["a", "b"], "c", 2).join(), "b,c");
  let r = recall(list, "", 3, -1);
  assert.equal(r.text, "kid");
  r = recall(list, "", r.at, -1);
  assert.equal(r.text, "kite");
  r = recall(list, "", r.at, -1);
  r = recall(list, "", r.at, -1);
  assert.equal(r.text, "gran", "the oldest stays");
  r = recall(list, "", r.at, 1);
  assert.equal(r.text, "kite");
  assert.equal(recall(list, "ki", 3, -1).text, "kid");
  assert.equal(recall(list, "ki", 2, -1).text, "kite", "only those that begin so");
  assert.deepEqual(recall(list, "ki", 2, 1), { at: 3, text: "ki" }, "past the newest: what was typed");
  assert.equal(findKey("a", "ArrowUp").do, "older");
  assert.equal(findKey("a", "ArrowDown").do, "newer");
  assert.equal(findKey("a", "p", { ctrl: true }).do, "older");
});

test("a line in the search box: keyword, chosen engine, Firefox's, or an address", () => {
  assert.equal(interpret("  ", ENGINES), null);
  assert.equal(interpret("wk red panda", ENGINES).url, "https://wiki.test/?q=red%20panda");
  assert.equal(interpret("red panda", ENGINES, "g").url, "https://hub.test/s?q=red%20panda");
  assert.equal(interpret("red panda", ENGINES).kind, "default");
  assert.equal(interpret("https://x.test/a?b=1", ENGINES, "g").url, "https://x.test/a?b=1");
  assert.deepEqual(offers("w", ENGINES).map((e) => e.keyword), ["wk", "wko"]);
  assert.deepEqual(offers("hub", ENGINES).map((e) => e.name), ["GitHub"]);
  assert.deepEqual(offers("wk x", ENGINES), []);
  assert.equal(complete("g", ENGINES), "gh ");
  assert.equal(complete("w", ENGINES), "wk");
  assert.equal(complete("zz", ENGINES), "zz");
  assert.equal(complete("wk a", ENGINES), "wk a");
  assert.deepEqual(press([], -1, "s").action, { do: "search" });
});

test("searching opens a new tab in front, or uses an empty one, or this one", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  const open = () => [...t.sim.tabs.values()].filter((x) => x.windowId === t.winId);
  await t.run("engines:save", { name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" });
  await t.run("quicksearch:go", { text: "wk red panda", windowId: t.winId });
  await settle();
  const made = open().find((x) => x.url === "https://wiki.test/?q=red%20panda");
  assert.ok(made && made.active, "a new tab, in front");
  assert.equal(open().length, 2);
  await t.run("quicksearch:go", { text: "wk otter", windowId: t.winId, here: true });
  await settle();
  assert.equal(open().length, 2);
  assert.equal(open().find((x) => x.id === made.id).url, "https://wiki.test/?q=otter");
  const before = open().length;
  await t.run("quicksearch:go", { text: "plain words", windowId: t.winId });
  await settle(600);
  assert.equal(open().length, before + 1, "Firefox's own engine, in a new tab");
  assert.ok(open().some((x) => x.active && x.url.includes("plain")));
});

test("the search box's shortcut puts its page in the drop-down, then puts the menu back", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  t.sim.E.command.dispatch("search-box", { windowId: t.winId });
  await settle();
  assert.equal(t.sim.popupOpens, 1);
  assert.match(t.sim.popupShown, /search\/search\.html$/);
  assert.equal(t.sim.popup, null);
});
