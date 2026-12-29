// 0.32: the search box's "gs" form and completion, where a searched tab goes, and J K as walk keys by default.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle, T } from "./helpers.js";
import { interpret, offers, complete } from "../src/lib/websearch.js";

const u = (n) => `https://${n}.test/`;
const ENGINES = [
  { id: "y", name: "YouTube", keyword: "@youtube", url: "https://tube.test/?q=%s" },
  { id: "w", name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" },
  { id: "a", name: "Arch wiki", keyword: "aw", url: "https://arch.test/?q=%s" },
];

test("gs <keyword> means what it means in the address bar, with or without the @", () => {
  assert.equal(interpret("gs wk red panda", ENGINES).url, "https://wiki.test/?q=red%20panda");
  assert.equal(interpret("gs youtube cats", ENGINES).url, "https://tube.test/?q=cats");
  assert.equal(interpret("gs @youtube cats", ENGINES).url, "https://tube.test/?q=cats");
  assert.equal(interpret("@youtube cats", ENGINES).url, "https://tube.test/?q=cats");
  assert.equal(interpret("youtube cats", ENGINES).kind, "default", "without gs or @, an ordinary search");
  assert.equal(interpret("gs red panda", ENGINES).query, "red panda", "no engine named: the words, without gs");
  assert.equal(interpret("gs", ENGINES).query, "gs");
  const scholar = [...ENGINES, { id: "s", name: "Scholar", keyword: "gs", url: "https://scholar.test/?q=%s" }];
  assert.equal(interpret("gs quarks", scholar).url, "https://scholar.test/?q=quarks", "an engine called gs keeps its keyword");
  assert.equal(interpret("gs wk quarks", scholar).url, "https://wiki.test/?q=quarks");
});

test("Tab finishes a keyword from its start, past an @, or from the engine's name", () => {
  assert.equal(complete("yout", ENGINES), "@youtube ");
  assert.equal(complete("@yo", ENGINES), "@youtube ");
  assert.equal(complete("gs yout", ENGINES), "gs @youtube ");
  assert.equal(complete("arch", ENGINES), "aw ");
  assert.equal(complete("wikip", ENGINES), "wk ");
  assert.equal(complete("wk", ENGINES), "wk ");
  assert.equal(complete("zz", ENGINES), "zz");
  assert.equal(complete("yout cats", ENGINES), "yout cats");
  assert.deepEqual(offers("gs ", ENGINES).map((e) => e.id), ["y", "w", "a"]);
  assert.deepEqual(offers("gs yo", ENGINES).map((e) => e.id), ["y"]);
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, name: `E${i}`, keyword: `k${i}`, url: "https://e.test/%s" }));
  assert.equal(offers("", many).length, 30, "every engine is listed");
});

const open = (t) => [...t.sim.tabs.values()].filter((x) => x.windowId === t.winId);

test("the searched tab is the next sibling of the tab you are on", async () => {
  const t = await boot({ seed: ["a", "b", "c"].map((n) => ({ url: u(n), title: n, active: n === "a" })) });
  await t.run("engines:save", { name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" });
  await t.run("tree:move", { id: t.nodeByUrl(u("b")), parentId: t.nodeByUrl(u("a")), index: 0 });
  await t.run("tab:activate", { id: t.nodeByUrl(u("b")), windowId: t.winId });
  await settle();
  await t.run("quicksearch:go", { text: "wk x", windowId: t.winId });
  await settle();
  const node = () => t.m.tree.get(t.nodeByUrl("https://wiki.test/?q=x"));
  assert.equal(node().parentId, t.nodeByUrl(u("a")), "beside b, under a");
  const kids = T.childrenOf(t.m.tree.all(), t.nodeByUrl(u("a")), t.panelId).map((n) => n.url);
  assert.deepEqual(kids, [u("b"), "https://wiki.test/?q=x"]);
});

test("at the top level it goes right after the tab, not at the top; Firefox's engine too", async () => {
  const t = await boot({ seed: ["a", "b", "c"].map((n) => ({ url: u(n), title: n, active: n === "b" })) });
  await t.run("quicksearch:go", { text: "plain words", windowId: t.winId });
  await settle(600);
  const order = T.childrenOf(t.m.tree.all(), null, t.panelId).map((n) => n.url);
  assert.equal(order.length, 4);
  assert.deepEqual(order.slice(0, 2), [u("a"), u("b")]);
  assert.match(order[2], /plain/);
});

test("an empty tab you are on is used for the search", async () => {
  const t = await boot({ seed: [{ url: u("a"), title: "a" }, { url: "about:newtab", title: "New Tab", active: true }] });
  await t.run("engines:save", { name: "Wikipedia", keyword: "wk", url: "https://wiki.test/?q=%s" });
  await t.run("quicksearch:go", { text: "wk x", windowId: t.winId });
  await settle();
  assert.equal(open(t).length, 2);
  assert.ok(open(t).some((x) => x.url === "https://wiki.test/?q=x" && x.active));
});

test("an install that held the old default gets J and K too, once", async () => {
  const first = await boot({ seed: [{ url: u("a"), title: "a", active: true }] });
  await first.run("settings:set", { module: "walk", key: "keys", value: "arrows" });
  await first.kernel.ctx.store.flush();
  delete first.sim.storage["grove:v1"].walk; // as an earlier version left it
  const again = await boot({ existing: first });
  assert.equal(again.m.settings.get("walk", "keys"), "both");
  await again.run("settings:set", { module: "walk", key: "keys", value: "arrows" });
  await again.kernel.ctx.store.flush();
  const third = await boot({ existing: again });
  assert.equal(third.m.settings.get("walk", "keys"), "arrows", "a choice made since stays");
});
