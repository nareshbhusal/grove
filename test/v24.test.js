// 0.27: the tree menu in the sidebar (where the shortcut opens it, keys passed on from the page), gt / gs in the
// menu, and shortcut names.
import { localFilesBlocked } from "../src/lib/file-access.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import * as S from "../src/lib/switcher.js";
import { comboFrom, tidyCombo } from "../src/lib/shortcuts.js";
import { forwards } from "../src/modules/switcher.js";

const u = (name) => `https://${name}.test/`;

test("gt and gs look at the next and previous panel", () => {
  const nodes = Object.fromEntries(["p", "q", "r"].map((panelId, i) => [`n${i}`, { id: `n${i}`, type: "tab", parentId: null, order: 0, panelId }]));
  const view = { nodes, panels: [{ id: "p" }, { id: "q" }, { id: "r" }], panelId: "p", folderId: null, activeId: "n0", pinned: [], digits: new Map() };
  let ui = S.open(view);
  const type = (...keys) => { for (const k of keys) ui = S.press(view, ui, ...[].concat(k)).ui; return ui.panelId; };
  assert.equal(type("g", "t"), "q");
  assert.equal(type("g", "t"), "r");
  assert.equal(type("g", "t"), "p", "wraps");
  assert.equal(type("g", "s"), "r");
  assert.equal(type("g", ["Shift", { shift: true }], ["T", { shift: true }]), "q");
  assert.equal(type("s"), "q", "s on its own does nothing");
  assert.equal(type("g", "j", "t"), "q", "another key in between ends the sequence");
});

test("shortcut names, pressed or typed", () => {
  assert.equal(comboFrom({ key: " ", code: "Space", altKey: true }), "Alt+Space");
  assert.equal(comboFrom({ key: " ", code: "Space", altKey: true, shiftKey: true }), "Alt+Shift+Space");
  assert.equal(comboFrom({ key: "a", code: "KeyQ", ctrlKey: true }), "Ctrl+A", "the letter of your layout");
  assert.equal(comboFrom({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }), "Ctrl+Shift+1");
  assert.equal(comboFrom({ key: "F9", code: "F9" }), "F9");
  assert.equal(comboFrom({ key: "j", code: "KeyJ" }), null, "a plain letter");
  assert.equal(comboFrom({ key: "Alt", code: "AltLeft", altKey: true }), null);
  assert.equal(tidyCombo(" alt + shift+ space "), "Alt+Shift+Space");
  assert.equal(tidyCombo("ctrl+k"), "Ctrl+K");
  assert.equal(tidyCombo(""), "");
});

test("which pages can pass keys on", () => {
  assert.ok(forwards("https://example.com/"));
  assert.ok(!forwards("about:newtab"));
  assert.ok(!forwards("moz-extension://x/page.html"));
  assert.ok(!forwards("https://addons.mozilla.org/en-US/firefox/"));
});

async function setup({ place = "sidebar", url = u("x"), open = true } = {}) {
  const t = await boot({ seed: [{ url, title: "x", active: true }, { url: u("y"), title: "y" }] });
  await t.run("settings:set", { module: "switcher", key: "place", value: place });
  const tabId = t.tabByUrl(url).id;
  const sidebar = open ? t.sim.connectUi({ windowId: t.winId, surface: "sidebar" }) : null;
  await settle();
  const shortcut = async () => { await t.sim.E.command.dispatch("tree-menu", t.tabByUrl(url)); await settle(); };
  const sent = (port, type) => port.received.filter((m) => m.type === type);
  return { t, tabId, sidebar, shortcut, sent };
}
const capture = (t, tabId) => t.sim.pageMessages.filter(([id, m]) => id === tabId && m.type === "menu:capture").at(-1)?.[1].on;

test("set to drop-down, the shortcut opens the popup", async () => {
  const { t, shortcut, sidebar, sent } = await setup({ place: "popup" });
  await shortcut();
  assert.equal(t.sim.popupOpens, 1);
  assert.equal(sent(sidebar, "menu").length, 0);
});

test("in the sidebar: open, pass keys from the page, close", async () => {
  const { t, tabId, sidebar, shortcut, sent } = await setup();
  await shortcut();
  assert.equal(t.sim.popupOpens, 0);
  assert.equal(t.sim.sidebarOpens, 1);
  assert.deepEqual(sent(sidebar, "menu"), [{ type: "menu", on: true }]);
  await t.run("switcher:capture", { windowId: t.winId, on: true }); // the sidebar says its menu is up
  assert.equal(capture(t, tabId), true);
  assert.deepEqual(await t.sim.fromPage(tabId, { type: "menu:key", key: "j" }), { keep: true });
  assert.deepEqual(sent(sidebar, "menu-key"), [{ type: "menu-key", key: "j", ctrl: false, shift: false }]);
  await shortcut(); // again: closes
  assert.deepEqual(sent(sidebar, "menu").at(-1), { type: "menu", on: false });
  assert.equal(capture(t, tabId), false);
  assert.deepEqual(await t.sim.fromPage(tabId, { type: "menu:key", key: "j" }), { keep: false });
});

test("a closed sidebar is opened, and told when it is there", async () => {
  const { t, shortcut, sent } = await setup({ open: false });
  await shortcut();
  assert.equal(t.sim.sidebarOpens, 1);
  const sidebar = t.sim.connectUi({ windowId: t.winId, surface: "sidebar" });
  await settle();
  assert.deepEqual(sent(sidebar, "menu"), [{ type: "menu", on: true }]);
});

test("on a page extensions cannot run on, the drop-down opens instead", async () => {
  const { t, shortcut, sidebar, sent } = await setup({ url: "about:config" });
  await shortcut();
  assert.equal(t.sim.popupOpens, 1);
  assert.equal(sent(sidebar, "menu").length, 0);
  // unless the sidebar already has the keyboard
  await t.run("switcher:focus", { windowId: t.winId, on: true });
  await shortcut();
  assert.equal(t.sim.popupOpens, 1);
  assert.equal(sent(sidebar, "menu").length, 1);
});

test("on a local file that Firefox keeps Grove off, the menu says how to allow it", async () => {
  const { t, tabId, sidebar, shortcut, sent } = await setup();
  await t.browser.tabs.update(tabId, { url: "file:///home/me/page.html" });
  await settle();
  t.sim.noScripts.add(tabId);
  await shortcut();
  await t.run("switcher:capture", { windowId: t.winId, on: true });
  assert.match(sent(sidebar, "menu-note").at(-1).text, /Access local files on your computer/);
});

test("local files count as blocked only where Firefox makes it a switch, and it is off", async () => {
  const api = (version, allowed) => ({ runtime: { getBrowserInfo: async () => ({ version }) }, extension: { isAllowedFileSchemeAccess: async () => allowed } });
  assert.equal(await localFilesBlocked(api("162.0", false)), true);
  assert.equal(await localFilesBlocked(api("162.0", true)), false);
  assert.equal(await localFilesBlocked(api("146.0.1", false)), false); // it always said false there
  assert.equal(await localFilesBlocked({}), false);
});

test("a page that keeps its keys is said so; clicking the page or switching tab closes the menu", async () => {
  const { t, tabId, sidebar, shortcut, sent } = await setup();
  t.sim.noScripts.add(tabId);
  await shortcut();
  await t.run("switcher:capture", { windowId: t.winId, on: true });
  assert.match(sent(sidebar, "menu-note").at(-1).text, /keeps the keys/);
  t.sim.noScripts.clear();
  await t.run("switcher:capture", { windowId: t.winId, on: true });
  assert.equal(sent(sidebar, "menu-note").at(-1).text, "");
  assert.deepEqual(await t.sim.fromPage(tabId, { type: "menu:leave" }), { keep: false });
  assert.deepEqual(sent(sidebar, "menu").at(-1), { type: "menu", on: false });

  await t.run("switcher:capture", { windowId: t.winId, on: true });
  await t.browser.tabs.update(t.tabByUrl(u("y")).id, { active: true });
  await settle();
  assert.equal(capture(t, tabId), false);
  assert.deepEqual(sent(sidebar, "menu").at(-1), { type: "menu", on: false });
});

test("closing the shown tab from the menu keeps the menu, now fed by the next page", async () => {
  const { t, sidebar, shortcut, sent } = await setup();
  await shortcut();
  await t.run("switcher:capture", { windowId: t.winId, on: true });
  const before = sent(sidebar, "menu").length;
  await t.run("switcher:kill", { id: t.nodeByUrl(u("x")), windowId: t.winId });
  await settle();
  assert.equal(sent(sidebar, "menu").length, before);
  assert.equal(capture(t, t.tabByUrl(u("y")).id), true);
});

test("the sidebar going away lets the page go", async () => {
  const { t, tabId, sidebar, shortcut } = await setup();
  await shortcut();
  await t.run("switcher:capture", { windowId: t.winId, on: true });
  sidebar.disconnect();
  await settle();
  assert.equal(capture(t, tabId), false);
});
