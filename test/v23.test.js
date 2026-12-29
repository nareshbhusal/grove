// 0.26: the tree menu (lib/switcher.js keys and rows, switcher:open), and Alt+number skipping unloaded tabs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import * as S from "../src/lib/switcher.js";

const u = (name) => `https://${name}.test/`;
const panels = [{ id: "p", name: "Main" }, { id: "q", name: "Other" }];

// a, b > (b1, b2), F/ > (f1), note ; other panel: o. Pinned: pin.
function sample(extra = {}) {
  const n = (id, parentId, order, more = {}) => ({ id, parentId, order, panelId: "p", type: "tab", title: id, url: u(id), ...more });
  const nodes = Object.fromEntries([
    n("pin", null, 0, { pinned: true }), n("a", null, 1), n("b", null, 2), n("b1", "b", 0), n("b2", "b", 1),
    n("F", null, 3, { type: "folder", name: "Stuff" }), n("f1", "F", 0, { title: "Needle" }), n("memo", "F", 1, { type: "note", name: "memo" }),
    n("o", null, 0, { panelId: "q", title: "Needle elsewhere" }),
  ].map((x) => [x.id, x]));
  return { nodes, panels, panelId: "p", folderId: null, activeId: "a", pinned: ["pin"], digits: new Map([["pin", "1"], ["a", "2"], ["b", "3"]]), ...extra };
}
const ids = (view, ui) => S.rowsOf(view, ui).map((r) => r.id);
// Press keys one after another; the last effect is returned with the ui.
function type(view, ui, ...keys) {
  let effect = null;
  for (const k of keys) {
    const res = S.press(view, ui, ...[].concat(k));
    ui = res.ui;
    effect = res.effect;
  }
  return { ui, effect };
}

test("opens on the tab you are on; pinned first, notes left out", () => {
  const view = sample();
  const ui = S.open(view);
  assert.equal(ui.cursor, "a");
  assert.deepEqual(ids(view, ui), ["pin", "a", "b", "b1", "b2", "F", "f1"]);
});

test("moving, folding and unfolding change only the menu", () => {
  const view = sample();
  let { ui } = type(view, S.open(view), "j", "h"); // onto b, fold it
  assert.equal(ui.cursor, "b");
  assert.deepEqual(ids(view, ui), ["pin", "a", "b", "F", "f1"]);
  assert.equal(view.nodes.b.collapsed, undefined);
  ({ ui } = type(view, ui, "l", "l", "j")); // unfold, into the first child, the next
  assert.equal(ui.cursor, "b2");
  ({ ui } = type(view, ui, "h")); // a leaf: h goes to its parent
  assert.equal(ui.cursor, "b");
  ({ ui } = type(view, ui, "G"));
  assert.equal(ui.cursor, "f1");
  ({ ui } = type(view, ui, "j")); // wraps
  assert.equal(ui.cursor, "pin");
  ({ ui } = type(view, ui, "j", "g", "g"));
  assert.equal(ui.cursor, "pin");
});

test("the tab you are on is unfolded to", () => {
  const view = sample({ activeId: "b2" });
  view.nodes.b.collapsed = true;
  const ui = S.open(view);
  assert.equal(ui.cursor, "b2");
});

test("enter opens a tab or goes into a folder; digits are Alt+number's", () => {
  const view = sample();
  assert.deepEqual(type(view, S.open(view), "j", "Enter").effect, { type: "open", id: "b" });
  assert.deepEqual(type(view, S.open(view), "End", "k", "Enter").effect, { type: "enter", id: "F" });
  assert.deepEqual(type(view, S.open(view), "3").effect, { type: "open", id: "b" });
  assert.equal(type(view, S.open(view), "7").effect, null);
  assert.deepEqual(type(view, S.open(view), "x").effect, { type: "kill", id: "a" });
  assert.deepEqual(type(view, S.open(view), "Escape").effect, { type: "close" });
});

test("inside a folder: only its rows, and Backspace looks around it", () => {
  const view = sample({ folderId: "F", activeId: "f1" });
  let ui = S.open(view);
  assert.deepEqual(ids(view, ui), ["pin", "f1"]);
  ({ ui } = type(view, ui, "Backspace"));
  assert.equal(ui.cursor, "F");
  assert.deepEqual(ids(view, ui), ["pin", "a", "b", "b1", "b2", "F", "f1"]);
});

test("gt looks at another panel without going there", () => {
  const view = sample();
  let { ui } = type(view, S.open(view), "g", "t");
  assert.equal(ui.panelId, "q");
  assert.deepEqual(ids(view, ui), ["pin", "o"]);
  assert.equal(ui.cursor, "o");
  ({ ui } = type(view, ui, "g", "s"));
  assert.equal(ui.cursor, "a");
});

test("Tab folds and unfolds the branch under the row; Shift+Tab every level of it", () => {
  const view = sample();
  view.nodes.deep = { id: "deep", parentId: "b1", order: 0, panelId: "p", type: "tab", title: "deep", url: u("deep") };
  const all = ["pin", "a", "b", "b1", "deep", "b2", "F", "f1"];
  let { ui } = type(view, S.open(view), "j", "Tab");
  assert.deepEqual(ids(view, ui), ["pin", "a", "b", "F", "f1"]);
  assert.equal(ui.cursor, "b");
  ({ ui } = type(view, ui, "Tab"));
  assert.deepEqual(ids(view, ui), all);
  ({ ui } = type(view, ui, ["Tab", { shift: true }])); // fold all of b
  ({ ui } = type(view, ui, "Tab")); // one level back: b1 is still folded
  assert.deepEqual(ids(view, ui), ["pin", "a", "b", "b1", "b2", "F", "f1"]);
  ({ ui } = type(view, ui, "Tab", ["Tab", { shift: true }])); // fold b, then open all of it
  assert.deepEqual(ids(view, ui), all);
  const leaf = type(view, ui, "k"); // on a, which has nothing under it
  const res = S.press(view, leaf.ui, "Tab");
  assert.equal(res.used, true, "Tab never leaves the menu");
  assert.equal(res.ui.panelId, "p");
  assert.deepEqual(ids(view, res.ui), all);
  const filtering = type(view, res.ui, "/");
  assert.equal(S.press(view, filtering.ui, "Tab").used, true);
  assert.equal(view.nodes.b.collapsed, undefined, "the sidebar is left as it was");
});

test("/ filters every panel; letters are typed, arrows still move", () => {
  const view = sample();
  let { ui } = type(view, S.open(view), "/");
  assert.equal(ui.filtering, true);
  assert.equal(S.press(view, ui, "j").used, false, "j is typed into the box");
  ui = S.settle(view, { ...ui, query: "needle", cursor: null });
  assert.deepEqual(S.rowsOf(view, ui).map((r) => [r.id, r.where]), [["f1", "Stuff"], ["o", "Other"]]);
  const second = type(view, ui, "ArrowDown", "Enter");
  assert.deepEqual(second.effect, { type: "open", id: "o" });
  ({ ui } = type(view, ui, "Escape"));
  assert.equal(ui.filtering, false);
  assert.equal(ids(view, ui).length, 7);
});

test("the highlight stays put when its row goes", () => {
  const view = sample();
  const { ui } = type(view, S.open(view), "j");
  delete view.nodes.b;
  delete view.nodes.b1;
  delete view.nodes.b2;
  assert.equal(S.settle(view, ui).cursor, "F");
});

test("digitsFor: the first eight shown tabs, and 9 for the last", () => {
  const tabs = Array.from({ length: 12 }, (_, i) => ({ id: i, index: i, hidden: i === 0 }));
  const d = S.digitsFor(tabs, (id) => `n${id}`);
  assert.equal(d.get("n0"), undefined);
  assert.equal(d.get("n1"), "1");
  assert.equal(d.get("n8"), "8");
  assert.equal(d.get("n9"), undefined);
  assert.equal(d.get("n11"), "9");
});

test("switcher:open reaches a tab in another panel, going to that panel", async () => {
  const t = await boot({ seed: ["x", "y"].map((n) => ({ url: u(n), title: n })) });
  const other = await t.run("panel:create", { name: "Other", windowId: t.winId });
  const y = t.nodeByUrl(u("y"));
  await t.m.tree.move({ id: y, parentId: null, panelId: other });
  await t.m.panels.applyVisibility(t.winId);
  await settle();
  assert.equal(t.tabByUrl(u("y")).hidden, true);
  assert.equal(await t.run("switcher:open", { id: y, windowId: t.winId }), true);
  await settle();
  assert.equal(t.tabByUrl(u("y")).active, true);
  assert.equal(t.tabByUrl(u("y")).hidden, false);
  assert.equal(t.view().panelId, other);
});

const strip = async (t) =>
  (await t.browser.tabs.query({ windowId: t.winId }))
    .filter((x) => !x.hidden)
    .sort((a, b) => a.index - b.index)
    .map((x) => new URL(x.url).hostname.split(".")[0]);
const arranged = async (t) => { await settle(); await t.m.tabstrip.run(); };

test("Alt+number can pass over tabs that are not loaded", async () => {
  const t = await boot({ seed: ["x", "y", "z", "w"].map((n) => ({ url: u(n), title: n })) });
  await t.browser.tabs.update(t.tabByUrl(u("x")).id, { active: true });
  await t.browser.tabs.discard(t.tabByUrl(u("y")).id);
  await arranged(t);
  assert.deepEqual(await strip(t), ["x", "y", "z", "w"], "counted by default");
  await t.run("settings:set", { module: "tabstrip", key: "countUnloaded", value: false });
  await arranged(t);
  assert.deepEqual(await strip(t), ["x", "z", "w", "y"]);
  // loading it gives it its place back, by itself
  await t.browser.tabs.update(t.tabByUrl(u("y")).id, { active: true });
  await new Promise((r) => setTimeout(r, 400));
  await settle();
  assert.deepEqual(await strip(t), ["x", "y", "z", "w"]);
});
