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
