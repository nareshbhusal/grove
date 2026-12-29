// 0.28: Alt+PageUp / PageDown, shortcuts in backups, theme colours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import { walkOrder, nextTab } from "../src/lib/walk.js";
import * as S from "../src/lib/switcher.js";
import { paletteFrom, parseColor, contrast } from "../src/lib/theme.js";

const u = (name) => `https://${name}.test/`;

test("walkOrder reads like the sidebar; nextTab steps over what is folded or refused", () => {
  const n = (id, parentId, order, more = {}) => ({ id, parentId, order, panelId: "p", type: "tab", ...more });
  const nodes = Object.fromEntries(
    [n("a", null, 0, { collapsed: true }), n("a1", "a", 0), n("F", null, 1, { type: "folder" }), n("f", "F", 0), n("memo", null, 2, { type: "note" }), n("b", null, 3), n("pin", null, 4, { pinned: true })].map((x) => [x.id, x]),
  );
  const list = walkOrder(nodes, "p", null, ["pin"]);
  assert.deepEqual(list.map((x) => `${x.id}${x.shown ? "" : "-"}`), ["pin", "a", "a1-", "f", "b"]);
  assert.equal(nextTab(list, "a", 1), "f");
  assert.equal(nextTab(list, "a1", 1), "f", "from a folded tab, on from where it is");
  assert.equal(nextTab(list, "b", 1), "pin", "round the end");
  assert.equal(nextTab(list, "pin", -1), "b");
  assert.equal(nextTab(list, "a", 1, (id) => id !== "f"), "b");
  assert.equal(nextTab(list, "a", 1, () => false), null);
  assert.deepEqual(walkOrder(nodes, "p", "F").map((x) => x.id), ["f"]);
});

async function setup() {
  const t = await boot({ seed: ["a", "b", "c", "d"].map((n, i) => ({ url: u(n), title: n, active: i === 0 })) });
  const sidebar = t.sim.connectUi({ windowId: t.winId, surface: "sidebar" });
  await t.browser.tabs.update(t.tabByUrl(u("a")).id, { active: true });
  await t.browser.tabs.discard(t.tabByUrl(u("b")).id);
  await settle();
  const active = async () => new URL((await t.browser.tabs.query({ windowId: t.winId, active: true }))[0].url).hostname[0];
  const press = async (name) => { await t.sim.E.command.dispatch(name); await settle(); await settle(); };
  const set = (key, value, module = "walk") => t.run("settings:set", { module, key, value });
  return { t, sidebar, active, press, set };
}

test("Alt+PageDown / PageUp go to the next and previous loaded tab", async () => {
  const { active, press } = await setup();
  await press("walk-down");
  assert.equal(await active(), "c", "b is not loaded");
  await press("walk-down");
  await press("walk-down");
  assert.equal(await active(), "a", "round the end");
  await press("walk-up");
  assert.equal(await active(), "d");
});

test("a held key goes on from where it got to", async () => {
  const { t, active } = await setup();
  t.sim.E.command.fire("walk-down");
  t.sim.E.command.fire("walk-down");
  await settle();
  await settle();
  assert.equal(await active(), "d");
});

test("not loaded ones can be included, and the keys turned off", async () => {
  const { active, press, set } = await setup();
  await set("skipUnloaded", false);
  await press("walk-down");
  assert.equal(await active(), "b");
  await set("enabled", false);
  await press("walk-down");
  assert.equal(await active(), "b");
});

test("select mode: the drop-down opens and is told to move, without switching", async () => {
  const { t, active, press, set } = await setup();
  await set("mode", "select");
  await press("walk-down");
  assert.equal(t.sim.popupOpens, 1);
  const popup = t.sim.connectUi({ windowId: t.winId, surface: "popup" });
  await settle();
  const steps = () => popup.received.filter((m) => m.type === "menu-step").map((m) => m.dir);
  assert.deepEqual(steps(), [1]);
  await press("walk-up"); // it is up: no second opening
  assert.equal(t.sim.popupOpens, 1);
  assert.deepEqual(steps(), [1, -1]);
  assert.equal(await active(), "a");
});

test("select mode, menu in the sidebar", async () => {
  const { sidebar, press, set } = await setup();
  await set("mode", "select");
  await set("place", "sidebar", "switcher");
  await press("walk-down");
  await press("walk-down");
  assert.deepEqual(sidebar.received.filter((m) => m.type === "menu-step").map((m) => m.dir), [1, 1]);
});

test("in the menu the step goes from tab to tab, past folders and unloaded ones", () => {
  const n = (id, order, more = {}) => ({ id, parentId: null, order, panelId: "p", type: "tab", tabId: order + 1, ...more });
  const nodes = Object.fromEntries([n("a", 0), n("F", 1, { type: "folder" }), n("b", 2, { discarded: true }), n("c", 3)].map((x) => [x.id, x]));
  const view = { nodes, panels: [{ id: "p" }], panelId: "p", folderId: null, activeId: "a", pinned: [], digits: new Map() };
  const ui = S.open(view);
  assert.equal(S.step(view, ui, 1, true).cursor, "c");
  assert.equal(S.step(view, ui, 1, false).cursor, "b");
  assert.equal(S.step(view, ui, -1, true).cursor, "c");
});

test("changed shortcuts travel in a full export and are set again on import", async () => {
  const { t } = await setup();
  const plain = JSON.parse((await t.run("io:export", { scope: "all", format: "json" })).text);
  assert.equal(plain.shortcuts, undefined);
  await t.browser.commands.update({ name: "tree-menu", shortcut: "Alt+Space" });
  const file = (await t.run("io:export", { scope: "all", format: "json" })).text;
  assert.deepEqual(JSON.parse(file).shortcuts, { "tree-menu": "Alt+Space" });
  t.sim.shortcuts.clear();
  const report = await t.run("io:import", { text: file, mode: "merge" });
  assert.equal(report.shortcuts, 1);
  assert.equal(t.sim.shortcuts.get("tree-menu"), "Alt+Space");
});

test("the new settings are in a full export", async () => {
  const { t, set } = await setup();
  await set("mode", "select");
  await set("countUnloaded", false, "tabstrip");
  await set("place", "sidebar", "switcher");
  const { settings } = JSON.parse((await t.run("io:export", { scope: "all", format: "json" })).text);
  assert.equal(settings.walk.mode, "select");
  assert.equal(settings.tabstrip.countUnloaded, false);
  assert.equal(settings.switcher.place, "sidebar");
  assert.equal(settings.appearance.followTheme, true);
});

test("theme colours: taken as they are when readable, mended when not", () => {
  assert.deepEqual(parseColor("#fff"), [255, 255, 255, 1]);
  assert.deepEqual(parseColor("rgba(0, 10, 20, .5)"), [0, 10, 20, 0.5]);
  assert.deepEqual(parseColor([1, 2, 3]), [1, 2, 3, 1]);
  assert.equal(parseColor("tomato"), null);
  assert.equal(paletteFrom(null), null);
  assert.equal(paletteFrom({}), null);

  const p = paletteFrom({ sidebar: "#282a36", sidebar_text: "#f8f8f2", sidebar_highlight: "#bd93f9", popup: "#000000", popup_text: "#ffffff" });
  assert.equal(p.bg, "#282a36");
  assert.equal(p.fg, "#f8f8f2");
  assert.equal(p.accent, "#bd93f9");
  assert.equal(p.scheme, "dark");
  assert.equal(paletteFrom({ sidebar: "#282a36", popup: "#000000", popup_text: "#fff" }, { surface: "popup" }).bg, "#000000");

  const murky = paletteFrom({ toolbar: "#202020", toolbar_text: "#333333", frame: "#101010" });
  assert.ok(contrast(parseColor(murky.fg), parseColor(murky.bg)) >= 4.5);
  assert.ok(contrast(parseColor(murky.fgDim), parseColor(murky.bg)) >= 3.2);
  // a see-through toolbar is seen over the frame
  assert.equal(paletteFrom({ toolbar: "rgba(255,255,255,0.5)", frame: "#000000" }).bg, "#808080");
});

test("every press is noted with what came of it, so a silent key can be told from a lost one", async () => {
  const { t, press, set } = await setup();
  const last = async () => (await t.run("diag:list", { kind: "walk" }))[0];
  await press("walk-down");
  assert.deepEqual([(await last()).dir, (await last()).result], ["down", "went to “c”"]);
  for (const n of ["a", "d"]) await t.browser.tabs.discard(t.tabByUrl(u(n)).id);
  await settle();
  await press("walk-up");
  assert.match((await last()).result, /nothing to go to: the other 3 in sight here are not loaded/);
  await set("enabled", false);
  await press("walk-up");
  assert.match((await last()).result, /switched off/);
});
