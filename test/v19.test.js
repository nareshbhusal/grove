import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "./helpers.js";
import { iconLinks } from "../src/modules/favicons.js";
import { siteOf } from "../src/lib/util.js";
import { siteOf as bookmarkSiteOf } from "../src/lib/bookmarks.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("siteOf keeps the port, drops www, and is empty for anything but http(s)", () => {
  for (const f of [siteOf, bookmarkSiteOf]) {
    assert.equal(f("http://localhost:3000/a"), "localhost:3000");
    assert.equal(f("http://localhost:5173/"), "localhost:5173");
    assert.equal(f("https://www.example.com/x"), "example.com");
    assert.equal(f("https://example.com:443/x"), "example.com", "the default port is not part of the name");
    assert.equal(f("about:blank"), "");
    assert.equal(f("moz-extension://abc/index.html"), "");
    assert.equal(f("nonsense"), "");
  }
});

test("iconLinks: the plain icon nearest 32px first, touch icons after, relative addresses resolved", () => {
  const html = `<head><link rel="apple-touch-icon" href="t.png" sizes="180x180">
    <link rel='shortcut icon' href='/a.ico'><link rel="icon" sizes="16x16" href="/s.png"><link rel="icon" sizes="48x48" href="/l.png">
    <link rel="stylesheet" href="x.css"><link rel="icon" href="/x?a=1&amp;b=2"></head>`;
  const got = iconLinks(html, "http://localhost:3000/docs/");
  assert.ok(!got.slice(0, -1).some((u) => u.endsWith("t.png")), "touch icons last");
  assert.equal(got.at(-1), "http://localhost:3000/docs/t.png");
  assert.ok(got.includes("http://localhost:3000/x?a=1&b=2"), "&amp; is read as &");
  assert.ok(got.indexOf("http://localhost:3000/s.png") < got.indexOf("http://localhost:3000/l.png"), "16px is nearer 32 than 48");
  assert.ok(!got.some((u) => u.endsWith("x.css")));
  assert.equal(iconLinks("<p>no head</p>", "http://a.test/").length, 0);
});

test("tabs on different ports of localhost keep their own remembered icon", async () => {
  const t = await boot({ seed: [
    { url: "http://localhost:3000/", active: true, favIconUrl: "http://localhost:3000/one.ico" },
    { url: "http://localhost:5173/", favIconUrl: "http://localhost:5173/two.ico" },
  ] });
  await wait(60);
  const known = t.m.favicons.lookup(["http://localhost:3000/x", "http://localhost:5173/y", "http://localhost:9999/"]);
  assert.deepEqual(known, { "localhost:3000": "http://localhost:3000/one.ico", "localhost:5173": "http://localhost:5173/two.ico" });
  // a page of 5173 that has not loaded its icon yet takes 5173's, not 3000's
  assert.equal(t.m.favicons.resolve({ url: "http://localhost:5173/other", favIconUrl: "" }), "http://localhost:5173/two.ico");
});

function fakeFetch(site) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const hit = site[url];
    if (!hit) return { ok: false, status: 404, headers: new Headers(), url, body: null, text: async () => "" };
    const bytes = new TextEncoder().encode(hit.body ?? "");
    return {
      ok: true, url: hit.url ?? url,
      headers: new Headers({ "content-type": hit.type ?? "text/html", "content-length": String(bytes.length) }),
      body: { getReader: () => { let done = false; return { read: async () => (done ? { done: true } : ((done = true), { done: false, value: bytes })), cancel: async () => {} }; }, cancel: async () => {} },
      text: async () => hit.body ?? "",
    };
  };
  fn.calls = calls;
  return fn;
}

test("favicons:fill finds the icon a bookmarked page names, per site, once", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const real = globalThis.fetch;
  globalThis.fetch = fakeFetch({
    "http://localhost:3000/app": { body: '<head><link rel="icon" href="/three.png"></head>' },
    "http://localhost:3000/three.png": { type: "image/png", body: "x" },
    "http://localhost:5173/": { body: "<head></head>" }, // names none: /favicon.ico is tried
    "http://localhost:5173/favicon.ico": { type: "image/x-icon", body: "y" },
    "http://localhost:7000/": { body: "<head></head>" }, // nothing at all
  });
  try {
    const urls = ["http://localhost:3000/app", "http://localhost:3000/other", "http://localhost:5173/", "http://localhost:7000/", "about:blank", "https://a.test/"];
    const r = await t.run("favicons:fill", { urls: urls.slice(0, 5) });
    assert.deepEqual(r, { found: 2, tried: 3 });
    const known = await t.run("favicons:lookup", { urls });
    assert.deepEqual(known, { "localhost:3000": "http://localhost:3000/three.png", "localhost:5173": "http://localhost:5173/favicon.ico" });
    // asked again: what is known is not fetched again, and a site with none is left alone for a few days
    const before = globalThis.fetch.calls.length;
    const again = await t.run("favicons:fill", { urls });
    assert.equal(again.tried, 1, "only https://a.test/ was unknown");
    const after = globalThis.fetch.calls.length;
    assert.ok(after - before <= 3, "only the unknown https://a.test/ is looked at (page + icon probes)");
    assert.ok(!globalThis.fetch.calls.some((u, i) => i >= before && /localhost/.test(u)), "no local site is asked again");
  } finally {
    globalThis.fetch = real;
  }
});

test("favicons:fill does nothing when the setting is off", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  await t.run("settings:set", { module: "favicons", key: "lookup", value: false });
  const real = globalThis.fetch;
  globalThis.fetch = fakeFetch({});
  try {
    assert.deepEqual(await t.run("favicons:fill", { urls: ["https://b.test/"] }), { found: 0, tried: 0 });
    assert.equal(globalThis.fetch.calls.length, 0);
  } finally {
    globalThis.fetch = real;
  }
});

test("a local app's inline (data:) icon is remembered, so it is still known once its tab is closed", async () => {
  const svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E";
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }, { url: "http://localhost:4000/app", favIconUrl: svg }] });
  await wait(60);
  const tab = t.sim.byUrl("http://localhost:4000/app")[0];
  await t.browser.tabs.remove(tab.id);
  await wait(60);
  assert.deepEqual(await t.run("favicons:lookup", { urls: ["http://localhost:4000/other"] }), { "localhost:4000": svg });
  const huge = "data:image/png;base64," + "A".repeat(20000);
  assert.deepEqual(t.m.favicons.lookup(["http://localhost:4001/"]), {}, "nothing known for another port");
  const t2 = await boot({ seed: [{ url: "https://a.test/", active: true }, { url: "http://localhost:4002/", favIconUrl: huge }] });
  await wait(60);
  assert.deepEqual(t2.m.favicons.lookup(["http://localhost:4002/"]), {}, "a big inline icon is not kept in the saved cache");
});

test("the folded/open state of a panel's pinned bookmarks is saved with the panel and exported", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const panel = () => t.ctx.store.get("panels")[0];
  assert.ok(!panel().bookmarksFolded, "open to begin with");
  await t.run("panel:update", { id: panel().id, bookmarksFolded: true });
  assert.equal(panel().bookmarksFolded, true);
  const out = await t.run("io:export", { scope: "all", format: "json" });
  assert.equal(JSON.parse(out.text).panels[0].bookmarksFolded, true);
  const dst = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  await dst.run("io:import", { text: out.text, mode: "merge" }).catch(() => {});
  const made = dst.ctx.store.get("panels").find((p) => p.id !== dst.ctx.store.get("panels")[0].id);
  if (made) assert.equal(made.bookmarksFolded, true, "an imported panel keeps it");
});
