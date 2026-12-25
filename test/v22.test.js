// 0.25: Firefox's own tab order follows the sidebar, so Alt+number counts rows as you read them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import { steady, treeOrder } from "../src/modules/tabstrip.js";

const u = (name) => `https://${name}.test/`;

// What Alt+1…9 would count: Firefox's tabs that are not hidden, in strip order.
const strip = async (t, { hidden = false } = {}) =>
  (await t.browser.tabs.query({ windowId: t.winId }))
    .filter((x) => hidden || !x.hidden)
    .sort((a, b) => a.index - b.index)
    .map((x) => new URL(x.url).hostname.split(".")[0]);

async function arranged(t) {
  await settle();
  await t.m.tabstrip.run();
}

// x, y > (ya, yb), z — made in an order unlike the tree's.
async function sample() {
  const t = await boot({ seed: ["x", "z", "yb", "y", "ya"].map((n) => ({ url: u(n), title: n })) });
  const id = (n) => t.nodeByUrl(u(n));
  await t.m.tree.move({ id: id("y"), parentId: null, index: 1 });
  await t.m.tree.move({ id: id("ya"), parentId: id("y"), index: 0 });
  await t.m.tree.move({ id: id("yb"), parentId: id("y"), index: 1 });
  await t.m.tree.move({ id: id("z"), parentId: null, index: 2 });
  return { t, id };
}

test("steady keeps the longest run already in order", () => {
  const rank = new Map([[1, 0], [2, 1], [3, 2], [4, 3]]);
  assert.deepEqual([...steady([4, 1, 2, 3], rank)].sort(), [1, 2, 3]);
  assert.equal(steady([], rank).size, 0);
});

test("treeOrder: rows that show first, folded ones after, panel by panel", () => {
  const n = (id, parentId, order, extra = {}) => ({ id, parentId, order, panelId: "p", ...extra });
  const nodes = Object.fromEntries(
    [n("a", null, 0, { collapsed: true }), n("a1", "a", 0), n("b", null, 1), n("o", null, 0, { panelId: "q" })].map((x) => [x.id, x]),
  );
  assert.deepEqual(treeOrder(nodes, ["p", "q"]), ["a", "b", "a1", "o"]);
  assert.deepEqual(treeOrder(nodes, ["p", "q"], new Set(["a"])), ["a", "a1", "b", "o"]);
});

test("the strip reads like the tree without its branches", async () => {
  const { t } = await sample();
  await arranged(t);
  assert.deepEqual(await strip(t), ["x", "y", "ya", "yb", "z"]);
});

test("it follows by itself when the tree changes", async () => {
  const { t, id } = await sample();
  await arranged(t);
  await t.m.tree.move({ id: id("z"), parentId: null, index: 0 });
  await new Promise((r) => setTimeout(r, 400)); // past the quiet time
  await settle();
  assert.deepEqual(await strip(t), ["z", "x", "y", "ya", "yb"]);
});

test("tabs folded away use up no numbers", async () => {
  const { t, id } = await sample();
  await t.run("tree:toggle", { id: id("y"), value: true });
  await arranged(t);
  assert.deepEqual(await strip(t), ["x", "y", "z", "ya", "yb"]);
});

test("inside a folder only its rows are counted, in order", async () => {
  const { t, id } = await sample();
  const folder = await t.run("folder:create", { nodeIds: [id("z"), id("y")], windowId: t.winId, name: "F" });
  await t.m.tree.move({ id: id("y"), parentId: folder, index: 0 });
  await t.m.tree.move({ id: id("z"), parentId: folder, index: 1 });
  await t.run("tree:toggle", { id: folder, value: true }); // folded in the tree, but we are inside it
  await t.m.windows.setView(t.winId, { panelId: t.panelId, folderId: folder });
  await arranged(t);
  assert.deepEqual(await strip(t), ["y", "ya", "yb", "z"]);
});

test("pinned tabs stay first", async () => {
  const { t } = await sample();
  await t.browser.tabs.update(t.tabByUrl(u("z")).id, { pinned: true });
  await arranged(t);
  assert.deepEqual(await strip(t), ["z", "x", "y", "ya", "yb"]);
});

test("switched off, Firefox's order is left alone", async () => {
  const { t } = await sample();
  await t.run("settings:set", { module: "tabstrip", key: "followTree", value: false });
  const before = await strip(t);
  await arranged(t);
  assert.deepEqual(await strip(t), before);
});

test("a tab in a Firefox tab group is not moved", async () => {
  const { t } = await sample();
  const grouped = t.tabByUrl(u("ya"));
  const moved = [];
  const { move, query } = t.browser.tabs;
  t.browser.tabs.query = async (q) => (await query(q)).map((x) => (x.id === grouped.id ? { ...x, groupId: 7 } : x));
  t.browser.tabs.move = async (tabId, opts) => { moved.push(tabId); return move(tabId, opts); };
  await arranged(t);
  assert.ok(moved.length > 0);
  assert.ok(!moved.includes(grouped.id));
});
