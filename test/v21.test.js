import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";

const U = (n) => `https://${n}.test/`;
const SEARCH = (q) => `https://search.test/?q=${encodeURIComponent(q)}`;
const active = (t) => [...t.sim.tabs.values()].find((x) => x.windowId === t.winId && x.active);

async function vimSetup() {
  const t = await boot({ seed: ["a", "b", "c"].map((n, i) => ({ url: U(n), active: i === 0 })) });
  await t.run("settings:set", { module: "vim", key: "enabled", value: true });
  t.tab = (n) => t.tabByUrl(U(n));
  t.cfg = (n) => t.sim.fromPage(t.tab(n).id, { type: "vim:config" });
  return t;
}
const menuOf = async (t, n) => t.run("ui:menu", { id: t.nodeByUrl(U(n)) });
const groupOf = (items) => items.find((i) => i.id === "session-Vim keys");

// ---- dropped links and text: switch or stay ----

test("a dropped link switches to its tab unless the setting says to stay", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }] });
  await t.run("tab:openUrls", { urls: [U("x")], windowId: t.winId, drop: true });
  await settle();
  assert.equal(active(t).url, U("x"), "default: in front");
  await t.run("settings:set", { module: "tabs", key: "dropLinksSwitch", value: false });
  await t.run("tab:openUrls", { urls: [U("y")], windowId: t.winId, drop: true });
  await settle();
  assert.equal(active(t).url, U("x"), "stayed where it was");
  assert.equal(t.sim.byUrl(U("y")).length, 1, "but it was opened");
  await t.run("tab:openUrls", { urls: [U("z")], windowId: t.winId });
  await settle();
  assert.equal(active(t).url, U("z"), "other callers (the address bar, the new tab menu) are not affected");
});

test("dropped text opens behind by default and switches when asked", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }] });
  await t.run("tab:search", { text: "one", windowId: t.winId });
  await settle();
  assert.equal(active(t).url, U("a"));
  assert.equal(t.sim.byUrl(SEARCH("one")).length, 1);
  await t.run("settings:set", { module: "tabs", key: "dropTextSwitch", value: true });
  await t.run("tab:search", { text: "two", windowId: t.winId });
  await settle();
  assert.equal(active(t).url, SEARCH("two"));
});

test("dropping on a panel you are not looking at never switches, whatever the setting", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }] });
  await t.run("settings:set", { module: "tabs", key: "dropTextSwitch", value: true });
  const other = await t.run("panel:create", { name: "Reading" });
  await t.run("tab:search", { text: "elsewhere", windowId: t.winId, panelId: other });
  await t.run("tab:openUrls", { urls: [U("far")], windowId: t.winId, panelId: other, drop: true });
  await settle();
  assert.equal(active(t).url, U("a"));
});

test("text sent to one of your own engines follows the text setting", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }] });
  const { engine } = await t.run("engines:save", { name: "Wiki", keyword: "w", url: "https://wiki.test/?s=%s" });
  await t.run("engines:setDrop", { id: engine.id });
  await t.run("tab:search", { text: "owl", windowId: t.winId });
  await settle();
  assert.equal(active(t).url, U("a"), "behind");
  assert.equal(t.sim.byUrl("https://wiki.test/?s=owl").length, 1);
});

// ---- vim keys, for now ----

test("vim keys can be switched off for one tab, and the page is told", async () => {
  const t = await vimSetup();
  assert.equal((await t.cfg("a")).active, true);
  t.sim.pageMessages.length = 0;
  assert.equal(await t.run("session:toggle", { key: "vim", scope: "tab", id: t.nodeByUrl(U("a")) }), true);
  await settle();
  assert.equal((await t.cfg("a")).active, false);
  assert.equal((await t.cfg("b")).active, true, "other tabs are untouched");
  assert.ok(t.sim.pageMessages.some(([id, m]) => id === t.tab("a").id && m.type === "vim:active" && m.active === false), "open page told at once");
  assert.equal(await t.sim.fromPage(t.tab("a").id, { type: "vim:key", action: "next" }), false, "its keys do nothing");
  assert.equal(await t.run("session:toggle", { key: "vim", scope: "tab", id: t.nodeByUrl(U("a")) }), false);
  assert.equal((await t.cfg("a")).active, true, "and back on");
});

test("vim keys off for a site cover every tab of it (www ignored), until the switch is flipped back", async () => {
  const t = await boot({ seed: [{ url: "https://news.test/a", active: true }, { url: "https://www.news.test/b" }, { url: "https://other.test/" }] });
  await t.run("settings:set", { module: "vim", key: "enabled", value: true });
  const id = t.nodeByUrl("https://news.test/a");
  await t.run("session:toggle", { key: "vim", scope: "site", id });
  const cfg = (u) => t.sim.fromPage(t.tabByUrl(u).id, { type: "vim:config" });
  assert.equal((await cfg("https://news.test/a")).active, false);
  assert.equal((await cfg("https://www.news.test/b")).active, false);
  assert.equal((await cfg("https://other.test/")).active, true);
});

test("pausing vim everywhere stops the sidebar's keys too, and resuming restores them", async () => {
  const t = await vimSetup();
  await t.run("session:toggle", { key: "vim", scope: "all", id: t.nodeByUrl(U("a")) });
  assert.equal(await t.run("vim:do", { action: "next", windowId: t.winId }), false);
  assert.equal((await t.cfg("b")).active, false);
  await t.run("session:toggle", { key: "vim", scope: "all", id: t.nodeByUrl(U("a")) });
  assert.equal((await t.cfg("b")).active, true);
});

test("the scroll keys can be switched off without the rest", async () => {
  const t = await vimSetup();
  await t.run("session:toggle", { key: "vim.scroll", scope: "tab", id: t.nodeByUrl(U("a")) });
  const c = await t.cfg("a");
  assert.equal(c.active, true);
  assert.equal(c.scroll, false);
  assert.equal(c.hints, true);
});

test("a tab's own switches go when it closes; a closed tab id is never reused by mistake", async () => {
  const t = await vimSetup();
  const tabId = t.tab("b").id;
  await t.run("session:toggle", { key: "vim", scope: "tab", id: t.nodeByUrl(U("b")) });
  assert.equal(t.m.session.isOff("vim", { tabId }), true);
  await t.sim.closeTab?.(tabId) ?? await t.browser.tabs.remove(tabId);
  await settle();
  assert.equal(t.m.session.isOff("vim", { tabId }), false);
});

test("'never on this site' adds the site to the exceptions once", async () => {
  const t = await vimSetup();
  assert.equal(await t.run("vim:exclude", { url: "https://www.a.test/page" }), true);
  assert.equal(t.m.settings.get("vim", "exceptions"), "a.test");
  assert.equal(await t.run("vim:exclude", { url: "https://a.test/" }), false, "already covered");
  await t.run("vim:exclude", { url: "https://b.test/" });
  assert.equal(t.m.settings.get("vim", "exceptions"), "a.test\nb.test");
  assert.equal((await t.cfg("a")).active, false);
});

// ---- the menu ----

test("a tab's menu has 'Vim keys…' with the switches that apply, and says what is on", async () => {
  const t = await vimSetup();
  let g = groupOf(await menuOf(t, "a"));
  assert.ok(g, "present when vim is on");
  assert.equal(g.label, "Vim keys…");
  const labels = () => g.children.filter((c) => !c.separator).map((c) => c.label);
  assert.ok(labels().includes("Turn vim keys off for this tab"));
  assert.ok(labels().includes("Turn vim keys off on a.test for this session"));
  assert.ok(labels().includes("Pause vim keys everywhere for this session"));
  assert.ok(labels().includes("Never use vim keys on a.test"));
  await t.run("session:toggle", { key: "vim", scope: "tab", id: t.nodeByUrl(U("a")) });
  g = groupOf(await menuOf(t, "a"));
  assert.ok(labels().includes("Turn vim keys on for this tab"), "the label follows the state");
  // run an item the way the sidebar does
  const item = g.children.find((c) => c.id === "session-vim-site");
  await t.run(item.command, item.args);
  assert.equal((await t.cfg("c")).active, true, "c is another site");
  assert.equal((await t.cfg("a")).active, false);
});

test("no 'Vim keys…' when nothing applies, and not on a multi-selection", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }, { url: U("b") }] });
  assert.equal(groupOf(await menuOf(t, "a")), undefined, "vim is off");
  await t.run("settings:set", { module: "vim", key: "enabled", value: true });
  assert.ok(groupOf(await menuOf(t, "a")));
  const bulk = await t.run("ui:menu", { ids: [t.nodeByUrl(U("a")), t.nodeByUrl(U("b"))] });
  assert.equal(groupOf(bulk), undefined);
});

test("vim sites listed in Settings are not offered switches", async () => {
  const t = await vimSetup();
  await t.run("settings:set", { module: "vim", key: "exceptions", value: "a.test" });
  assert.equal(groupOf(await menuOf(t, "a")), undefined);
  assert.ok(groupOf(await menuOf(t, "b")));
});

// ---- copy link ----

test("a tab's menu offers 'Copy link' with its address; several tabs copy all their links", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }, { url: U("b") }, { url: "about:blank" }] });
  const items = await menuOf(t, "a");
  const copy = items.find((i) => i.id === "copy-link");
  assert.deepEqual({ ui: copy.ui, text: copy.text }, { ui: "copy", text: U("a") });
  const bulk = await t.run("ui:menu", { ids: [t.nodeByUrl(U("a")), t.nodeByUrl(U("b"))] });
  const many = bulk.find((i) => i.id === "sel-copy");
  assert.equal(many.text, `${U("a")}\n${U("b")}`);
  assert.equal(many.label, "Copy 2 links");
  const blank = await t.run("ui:menu", { id: t.nodeByUrl("about:blank") });
  assert.equal(blank.find((i) => i.id === "copy-link"), undefined, "nothing to copy on a blank tab");
});

// ---- closing: when only unloaded tabs are left in the place you are looking at ----

async function folderSetup() {
  const t = await boot({ seed: ["a", "u", "b", "c"].map((n, i) => ({ url: U(n), active: i === 0 })) });
  const f = await t.run("folder:create", { name: "F", panelId: t.panelId, nodeIds: [t.nodeByUrl(U("a")), t.nodeByUrl(U("u"))], windowId: t.winId });
  const folderId = f.id ?? f;
  await settle(150);
  await t.m.windows.setView(t.winId, { panelId: t.panelId, folderId });
  await settle(300);
  await t.run("tab:unload", { id: t.nodeByUrl(U("u")) });
  await settle(200);
  return { t, folderId };
}

test("in a focused folder with only unloaded tabs left, closing opens a new tab in that folder and stays there", async () => {
  const { t, folderId } = await folderSetup();
  await t.browser.tabs.remove(t.tabByUrl(U("a")).id);
  await settle(600);
  const fresh = [...t.sim.tabs.values()].find((x) => x.url === "about:newtab");
  assert.ok(fresh?.active, "a new tab is in front");
  assert.equal(t.m.tree.get(t.nodeOf(fresh.id)).parentId, folderId, "inside the folder you were in");
  assert.deepEqual(t.m.windows.getView(t.winId), { panelId: t.panelId, folderId }, "still in the folder");
  assert.equal(t.tabByUrl(U("u")).discarded, true, "the unloaded tab is asleep again");
  assert.equal(t.tabByUrl(U("b")).hidden, true, "the loaded tabs outside the folder were never an option");
});

test("it does not matter how long Firefox takes to wake the unloaded tab", async () => {
  const { t } = await folderSetup();
  const update = t.browser.tabs.update.bind(t.browser.tabs);
  t.browser.tabs.update = async (id, props) => {
    if (props?.active && t.sim.tabs.get(id)?.discarded) await new Promise((r) => setTimeout(r, 150)); // a slow choice
    return update(id, props);
  };
  await t.browser.tabs.remove(t.tabByUrl(U("a")).id);
  await settle(900);
  assert.ok([...t.sim.tabs.values()].some((x) => x.url === "about:newtab" && x.active), "the new tab is in front");
  assert.equal(t.tabByUrl(U("u")).discarded, true);
});

// ---- where a tab opened from a link goes among its opener's children ----

const kidsOf = (t, opener) => t.m.tree.childrenOf?.(t.nodeByUrl(opener))?.map?.((n) => n.url)
  ?? Object.values(t.m.tree.all()).filter((n) => n.parentId === t.nodeByUrl(opener)).sort((a, b) => a.order - b.order).map((n) => n.url);

async function linksFrom(t, from, names) {
  for (const n of names) { await t.sim.openFrom(t.tabByUrl(from).id, U(n)); await settle(40); }
  await settle(100);
}

test("links open as children: oldest first by default, newest first on request", async () => {
  const t = await boot({ seed: [{ url: U("p"), active: true }] });
  await linksFrom(t, U("p"), ["k1", "k2", "k3"]);
  assert.deepEqual(kidsOf(t, U("p")), [U("k1"), U("k2"), U("k3")]);
  await t.run("settings:set", { module: "tabs", key: "childPlacement", value: "start" });
  await linksFrom(t, U("p"), ["k4", "k5"]);
  assert.deepEqual(kidsOf(t, U("p")), [U("k5"), U("k4"), U("k1"), U("k2"), U("k3")]);
});

test("'together' mode: a burst of links keeps its order above the older children; a later one starts a new block on top", async () => {
  const t = await boot({ seed: [{ url: U("p"), active: true }] });
  await t.run("settings:set", { module: "tabs", key: "childPlacement", value: "burst" });
  await linksFrom(t, U("p"), ["a1", "a2", "a3"]);
  assert.deepEqual(kidsOf(t, U("p")), [U("a1"), U("a2"), U("a3")]);
  await new Promise((r) => setTimeout(r, 4100)); // a pause
  await linksFrom(t, U("p"), ["b1", "b2"]);
  assert.deepEqual(kidsOf(t, U("p")), [U("b1"), U("b2"), U("a1"), U("a2"), U("a3")]);
});

test("the late 'opened from' signal follows the same order", async () => {
  const t = await boot({ seed: [{ url: U("p"), active: true }] });
  await t.run("settings:set", { module: "tabs", key: "childPlacement", value: "start" });
  await t.sim.openFrom(t.tabByUrl(U("p")).id, U("k1"), { signal: "late" });
  await settle(100);
  await t.sim.openFrom(t.tabByUrl(U("p")).id, U("k2"), { signal: "late" });
  await settle(150);
  assert.deepEqual(kidsOf(t, U("p")), [U("k2"), U("k1")]);
});

test("a tab you open yourself can go to the top of the list", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }, { url: U("b") }] });
  await t.run("settings:set", { module: "tabs", key: "newTabPlacement", value: "start" });
  await t.run("tab:new", { windowId: t.winId });
  await settle(100);
  const top = Object.values(t.m.tree.all()).filter((n) => n.parentId === null && n.panelId === t.panelId).sort((x, y) => x.order - y.order)[0];
  assert.equal(top.url, "about:newtab");
});

test("the new tab after the last loaded one closes goes to the very top of the folder you are in", async () => {
  const { t, folderId } = await folderSetup();
  // a deeper tab inside the folder, so 'a child of a child' would be possible
  await t.browser.tabs.remove(t.tabByUrl(U("a")).id);
  await settle(600);
  const fresh = [...t.sim.tabs.values()].find((x) => x.url === "about:newtab");
  const kids = Object.values(t.m.tree.all()).filter((n) => n.parentId === folderId).sort((x, y) => x.order - y.order);
  assert.equal(kids[0].id, t.nodeOf(fresh.id), "first in the folder");
  assert.equal(t.m.tree.get(kids[0].id).parentId, folderId);
});

test("and in a panel (no folder focused) it is the first tab of the panel, not under the unloaded tab", async () => {
  const t = await boot({ seed: [{ url: U("a"), active: true }, { url: U("u") }] });
  const child = await t.sim.openFrom(t.tabByUrl(U("u")).id, U("deep"));
  await settle(150);
  for (const n of ["u", "deep"]) await t.run("tab:unload", { id: t.nodeByUrl(U(n)) });
  await settle(150);
  await t.browser.tabs.remove(t.tabByUrl(U("a")).id);
  await settle(700);
  const fresh = [...t.sim.tabs.values()].find((x) => x.url === "about:newtab");
  assert.ok(fresh?.active);
  const node = t.m.tree.get(t.nodeOf(fresh.id));
  assert.equal(node.parentId, null, "top level");
  const top = Object.values(t.m.tree.all()).filter((n) => n.parentId === null && n.panelId === t.panelId).sort((x, y) => x.order - y.order)[0];
  assert.equal(top.id, node.id);
});
