// 0.34: the drop-down search box suggests bookmarks and history.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, settle } from "./helpers.js";
import { suggest } from "../src/lib/suggest.js";
import { wantsPages, offers } from "../src/lib/websearch.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1000 * DAY;
const page = (url, title, more = {}) => ({ url, title, ...more });

test("site names first, then what you bookmarked or go to often; every word has to be there", () => {
  const history = [
    page("https://blog.test/why-git-is-hard", "Why it is hard", { visitCount: 40, lastVisitTime: NOW }),
    page("https://github.com/", "GitHub", { visitCount: 5, lastVisitTime: NOW - 60 * DAY }),
    page("https://other.test/legit", "Legit", { visitCount: 1 }),
    page("https://git-scm.com/", "Git", { visitCount: 1 }),
  ];
  const got = suggest("git", { history }, NOW).map((x) => x.url);
  assert.equal(got[0], "https://github.com/");
  assert.equal(got.at(-1), "https://other.test/legit", "the word in the middle of another counts least");
  assert.deepEqual(suggest("git hard", { history }, NOW).map((x) => x.url), ["https://blog.test/why-git-is-hard"]);
  assert.deepEqual(suggest("  ", { history }, NOW), []);
});

test("a page in both is listed once, under the bookmark's name; only web addresses are offered", () => {
  const got = suggest("news", {
    history: [page("https://news.test", "Today's news | News", { visitCount: 3 })],
    bookmarks: [page("https://news.test/", "Morning read"), page("javascript:alert('news')", "news"), page("about:news", "news"), page("place:news", "news")],
  }, NOW);
  assert.deepEqual(got, [{ url: "https://news.test", title: "Morning read", bookmark: true }]);
});

test("pages are not suggested once an engine is named", () => {
  const engines = [{ id: "w", name: "Wikipedia", keyword: "wk", url: "https://wiki.test/%s" }, { id: "a", name: "Arch wiki", keyword: "aw", url: "https://arch.test/%s" }];
  assert.equal(wantsPages("wik", engines), true);
  assert.equal(wantsPages("wk", engines), true, "still being typed");
  assert.equal(wantsPages("wk cats", engines), false);
  assert.equal(wantsPages("gs wk", engines), false);
  assert.equal(wantsPages("two words", engines), true);
  assert.equal(wantsPages("", engines), false);
  assert.deepEqual(offers("w", engines, { keywordsOnly: true }).map((e) => e.id), ["w"]);
});

test("bookmarks by default, history when its setting is on", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", title: "a", active: true }] });
  await t.browser.bookmarks.create({ title: "Garden notes", url: "https://garden.test/" });
  t.sim.visited = [page("https://gardening.test/roses", "Roses", { visitCount: 2 })];
  const urls = async () => (await t.run("quicksearch:suggest", { text: "garden" })).map((x) => x.url);
  assert.deepEqual(await urls(), ["https://garden.test/"]);
  await t.run("settings:set", { module: "quicksearch", key: "suggestHistory", value: true });
  assert.deepEqual((await urls()).sort(), ["https://garden.test/", "https://gardening.test/roses"]);
  await t.run("settings:set", { module: "quicksearch", key: "suggestBookmarks", value: false });
  assert.deepEqual(await urls(), ["https://gardening.test/roses"]);
  delete t.browser.history; // no permission: Firefox leaves the API out
  assert.deepEqual(await urls(), []);
});

test("a suggestion opens as it is, in a new tab or in this one", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", title: "a", active: true }] });
  await t.run("quicksearch:go", { url: "https://x.test/a b", windowId: t.winId });
  await settle();
  const tabs = () => [...t.sim.tabs.values()].filter((x) => x.windowId === t.winId);
  assert.equal(tabs().length, 2);
  await t.run("quicksearch:go", { url: "https://y.test/", windowId: t.winId, here: true });
  await settle();
  assert.equal(tabs().length, 2);
  assert.ok(tabs().some((x) => x.url === "https://y.test/"));
  assert.equal(t.sim.searches.length, 0);
});
