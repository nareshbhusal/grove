import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "./helpers.js";
import { lz4Block, readMozlz4, writeMozlz4 } from "../src/lib/mozlz4.js";
import {
  validateEngine, buildUrl, matchKeyword, mergeEngines, fromFirefoxSettings, fromOpenSearch, fromGroveJson, sniff, toGroveJson, normalizeUrl,
} from "../src/lib/engines.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

// ---- mozlz4 ----------------------------------------------------------------------------

test("lz4 block: literals, then a match that copies from itself", () => {
  // "abc", a match of 7 bytes 3 back (overlapping: abcabca), then the literals "xy"
  const block = Uint8Array.from([0x33, 0x61, 0x62, 0x63, 0x03, 0x00, 0x20, 0x78, 0x79]);
  assert.equal(new TextDecoder().decode(lz4Block(block, 12)), "abcabcabcaxy");
});

test("lz4 block: lengths over 15 are carried in extra bytes", () => {
  const lit = "L".repeat(20); // 15 + 5
  // token: 15 literals + 0 -> literal run 20 (extra byte 5), then a match of 4+15+3=22 bytes, offset 1, then 1 literal
  const block = Uint8Array.from([0xff, 5, ...[...lit].map((c) => c.charCodeAt(0)), 0x01, 0x00, 3, 0x10, 0x5a]);
  const out = new TextDecoder().decode(lz4Block(block, 20 + 22 + 1));
  assert.equal(out, "L".repeat(42) + "Z");
});

test("mozlz4: the header is checked and a file written here reads back", () => {
  const text = JSON.stringify({ engines: [{ _name: "é", n: "x".repeat(300) }] });
  assert.equal(readMozlz4(writeMozlz4(text)), text);
  assert.throws(() => readMozlz4(new TextEncoder().encode("not a mozlz4 file at all")), /not a Firefox mozlz4/);
  const bad = writeMozlz4("hello world, hello world");
  bad[8] = 200; // claims a size the data does not have
  assert.throws(() => readMozlz4(bad), /damaged|ends early/);
  assert.throws(() => lz4Block(Uint8Array.from([0x11, 0x61, 0x09, 0x00]), 6), /damaged/, "a match that reaches before the start");
});

// ---- engine rules -------------------------------------------------------------------------

test("validateEngine: name, keyword, address", () => {
  const ok = validateEngine({ name: "  Wiki  ", keyword: " WK ", url: "https://en.wikipedia.org/w/index.php?search={searchTerms}" });
  assert.deepEqual(ok.engine, { name: "Wiki", keyword: "wk", url: "https://en.wikipedia.org/w/index.php?search=%s", icon: "" });
  assert.match(validateEngine({ name: "", url: "https://a.test/%s" }).error, /name/);
  assert.match(validateEngine({ name: "A", keyword: "two words", url: "https://a.test/%s" }).error, /one word/);
  assert.match(validateEngine({ name: "A", url: "ftp://a.test/%s" }).error, /http/);
  assert.match(validateEngine({ name: "A", url: "https://a.test/" }).error, /%s/);
  assert.equal(validateEngine({ name: "A", url: "https://a.test/%s", icon: "javascript:alert(1)" }).engine.icon, "", "an unsafe icon is dropped");
  assert.equal(normalizeUrl("https://a.test/?q={searchTerms?}&l={language}"), "https://a.test/?q=%s&l=");
});

test("buildUrl encodes the terms; matchKeyword takes the first word", () => {
  const e = { name: "Wiki", keyword: "wk", url: "https://w.test/?q=%s&again=%s" };
  assert.equal(buildUrl(e, "café & tea"), "https://w.test/?q=caf%C3%A9%20%26%20tea&again=caf%C3%A9%20%26%20tea");
  const list = [e, { name: "Maps", keyword: "m", url: "https://m.test/%s" }];
  assert.deepEqual(matchKeyword(list, "WK  pandas bears"), { engine: e, query: "pandas bears" });
  assert.deepEqual(matchKeyword(list, "wk"), { engine: e, query: "" });
  assert.equal(matchKeyword(list, "wiki pandas"), null);
  assert.equal(matchKeyword(list, "   "), null);
});

test("mergeEngines adds what is missing and says why it skipped the rest", () => {
  let n = 0;
  const have = [{ id: "e1", name: "Wiki", keyword: "wk", url: "https://w.test/%s", icon: "" }];
  const r = mergeEngines(have, [
    { name: "wiki", keyword: "", url: "https://other.test/%s" },      // same name
    { name: "Other", keyword: "wk", url: "https://o.test/%s" },       // same keyword
    { name: "Third", keyword: "", url: "https://w.test/%s" },         // same address
    { name: "Fine", keyword: "f", url: "https://f.test/?q={searchTerms}" },
    { name: "Broken", url: "nope" },
  ], () => `n${++n}`);
  assert.equal(r.added, 1);
  assert.deepEqual(r.engines.map((e) => e.name), ["Wiki", "Fine"]);
  assert.equal(r.engines[1].url, "https://f.test/?q=%s");
  assert.equal(r.skipped.length, 4);
  assert.match(r.skipped[0].why, /already there/);
  assert.equal(have.length, 1, "what was passed in is not changed");
});

// ---- readers --------------------------------------------------------------------------------

const FIREFOX = {
  version: 12,
  engines: [
    { id: "google", _name: "Google", _isAppProvided: true, _urls: [{ template: "https://www.google.com/search?q={searchTerms}", params: [] }] },
    { id: "u1", _name: "Wikipedia (en)", _loadPath: "[user]", _metaData: { alias: "wk" },
      _iconMapObj: { '{"width":16,"height":16}': "data:image/png;base64,AAAA" },
      _urls: [{ template: "https://en.wikipedia.org/wiki/Special:Search", params: [{ name: "search", value: "{searchTerms}" }, { name: "fulltext", value: "1" }] },
              { type: "application/x-suggestions+json", template: "https://en.wikipedia.org/w/api.php?q={searchTerms}" }] },
    { id: "u2", _name: "Old style", _loadPath: "[profile]/searchplugins/old.xml", _iconURL: "https://old.test/i.ico", _metaData: { alias: "old" },
      _urls: [{ type: "text/html", method: "GET", template: "https://old.test/?s={searchTerms}", params: [] }] },
    { id: "u3", _name: "Posts", _loadPath: "[user]", _urls: [{ template: "https://p.test/", method: "POST", params: [{ name: "q", value: "{searchTerms}" }] }] },
    { id: "addon", _name: "From an add-on", _loadPath: "[addon]foo@bar", _urls: [{ template: "https://a.test/?q={searchTerms}" }] },
    { id: "h", _name: "Hidden", hidden: true, _loadPath: "[user]", _urls: [{ template: "https://h.test/?q={searchTerms}" }] },
  ],
};

test("fromFirefoxSettings: the engines you added, with keyword, parameters and icon; POST ones are reported", () => {
  const { engines, unsupported } = fromFirefoxSettings(FIREFOX);
  assert.deepEqual(engines.map((e) => e.name), ["Wikipedia (en)", "Old style"]);
  assert.equal(engines[0].url, "https://en.wikipedia.org/wiki/Special:Search?search=%s&fulltext=1");
  assert.equal(engines[0].keyword, "wk");
  assert.equal(engines[0].icon, "data:image/png;base64,AAAA");
  assert.equal(engines[1].icon, "https://old.test/i.ico");
  assert.deepEqual(unsupported, ["Posts"]);
  const all = fromFirefoxSettings(FIREFOX, { all: true }).engines.map((e) => e.name);
  assert.ok(all.includes("Google") && all.includes("From an add-on") && !all.includes("Hidden"));
  assert.throws(() => fromFirefoxSettings({ nothing: 1 }), /no engines/);
});

test("fromOpenSearch reads the name, the page address, its parameters and the icon", () => {
  const xml = `<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
    <ShortName>Dict &amp; Co</ShortName>
    <Image width="16" height="16" type="image/x-icon">https://d.test/favicon.ico</Image>
    <Url type="application/x-suggestions+json" template="https://d.test/suggest?q={searchTerms}"/>
    <Url type="text/html" method="get" template="https://d.test/define?word={searchTerms}&amp;x=1"><Param name="lang" value="en"/></Url></OpenSearchDescription>`;
  assert.deepEqual(fromOpenSearch(xml), [{ name: "Dict & Co", keyword: "", url: "https://d.test/define?word={searchTerms}&x=1&lang=en", icon: "https://d.test/favicon.ico" }]);
  assert.throws(() => fromOpenSearch("<html></html>"), /not an OpenSearch/);
  assert.throws(() => fromOpenSearch('<OpenSearchDescription><Url type="text/html" method="post" template="https://p.test/"/></OpenSearchDescription>'), /POST/);
});

test("sniff and the Grove file round trip", () => {
  assert.equal(sniff(JSON.stringify(FIREFOX)), "firefox");
  assert.equal(sniff('<OpenSearchDescription></OpenSearchDescription>'), "opensearch");
  assert.equal(sniff("hello"), null);
  const file = toGroveJson([{ id: "x", name: "A", keyword: "a", url: "https://a.test/%s", icon: "" }]);
  assert.equal(sniff(JSON.stringify(file)), "grove");
  assert.deepEqual(fromGroveJson(file), [{ name: "A", keyword: "a", url: "https://a.test/%s", icon: "" }]);
  assert.throws(() => fromGroveJson({ groveEngines: 99 }), /newer/);
});

// ---- the module --------------------------------------------------------------------------------

test("engines: add, update, refuse duplicates, reorder, delete", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const { engine: wiki } = await t.run("engines:save", { name: "Wiki", keyword: "wk", url: "https://w.test/?q=%s" });
  const { engine: maps } = await t.run("engines:save", { name: "Maps", keyword: "m", url: "https://m.test/%s" });
  await assert.rejects(t.run("engines:save", { name: "wiki", url: "https://x.test/%s" }), /already an engine/);
  await assert.rejects(t.run("engines:save", { name: "Other", keyword: "wk", url: "https://x.test/%s" }), /keyword/);
  await assert.rejects(t.run("engines:save", { name: "Bad", url: "https://x.test/" }), /%s/);
  await t.run("engines:save", { id: wiki.id, name: "Wikipedia", keyword: "wk", url: "https://w.test/?q=%s" });
  await t.run("engines:move", { id: maps.id, to: 0 });
  assert.deepEqual((await t.run("engines:list")).engines.map((e) => e.name), ["Maps", "Wikipedia"]);
  assert.deepEqual(await t.run("engines:delete", { id: maps.id }), { removed: 1 });
  assert.equal((await t.run("engines:list")).engines.length, 1);
});

test("engines: open searches in a tab; dropped text uses the chosen engine, or a keyword when allowed", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const { engine } = await t.run("engines:save", { name: "Wiki", keyword: "wk", url: "https://w.test/?q=%s" });
  await t.run("engines:open", { keyword: "wk", query: "red panda", windowId: t.winId });
  await wait(100);
  assert.equal(t.sim.byUrl("https://w.test/?q=red%20panda").length, 1);

  // dropped text goes to Firefox's engine until one is chosen
  await t.run("tab:search", { text: "plain words", windowId: t.winId });
  assert.equal(t.sim.byUrl("https://w.test/?q=plain%20words").length, 0);
  await t.run("engines:setDrop", { id: engine.id });
  await t.run("tab:search", { text: "plain words", windowId: t.winId });
  await wait(100);
  assert.equal(t.sim.byUrl("https://w.test/?q=plain%20words").length, 1, "the chosen engine");

  await t.run("engines:setDrop", { id: "" });
  await t.run("tab:search", { text: "wk keyword words", windowId: t.winId });
  assert.equal(t.sim.byUrl("https://w.test/?q=keyword%20words").length, 0, "keywords in drops are off by default");
  await t.run("settings:set", { module: "engines", key: "keywordsInDrops", value: true });
  await t.run("tab:search", { text: "wk keyword words", windowId: t.winId });
  await wait(100);
  assert.equal(t.sim.byUrl("https://w.test/?q=keyword%20words").length, 1);
  await t.run("tab:search", { text: "wk", windowId: t.winId }); // a lone keyword is just text
  assert.equal(t.sim.byUrl("https://w.test/?q=").length, 0);
});

test("engines: the full Grove export carries them and an import brings them back, without duplicating", async () => {
  const a = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const { engine } = await a.run("engines:save", { name: "Wiki", keyword: "wk", url: "https://w.test/?q=%s" });
  await a.run("engines:save", { name: "Maps", keyword: "m", url: "https://m.test/%s" });
  await a.run("engines:setDrop", { id: engine.id });
  const out = await a.run("io:export", { scope: "all", format: "json" });
  assert.equal(JSON.parse(out.text).engines.list.length, 2);

  const b = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const r1 = await b.run("io:import", { text: out.text, mode: "merge" });
  assert.deepEqual(r1.engines, { added: 2, skipped: 0 });
  const got = await b.run("engines:list");
  assert.deepEqual(got.engines.map((e) => e.name), ["Wiki", "Maps"]);
  assert.equal(got.engines.find((e) => e.id === got.dropEngine).name, "Wiki", "the drop engine follows");
  const r2 = await b.run("io:import", { text: out.text, mode: "merge" });
  assert.deepEqual(r2.engines, { added: 0, skipped: 2 });
  assert.equal((await b.run("engines:list")).engines.length, 2);

  await b.run("engines:save", { name: "Extra", keyword: "x", url: "https://x.test/%s" });
  await b.run("io:import", { text: out.text, mode: "replace" });
  assert.deepEqual((await b.run("engines:list")).engines.map((e) => e.name), ["Wiki", "Maps"], "replace starts from the file's list");
});

test("engines: nothing is added to an export when there are none", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const out = await t.run("io:export", { scope: "all", format: "json" });
  assert.equal("engines" in JSON.parse(out.text), false);
});

test("engines: import from Firefox's file (as the options page sends it), OpenSearch and Grove's own", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const file = b64(writeMozlz4(JSON.stringify(FIREFOX)));
  const r = await t.run("engines:import", { mozlz4: file });
  assert.equal(r.format, "Firefox");
  assert.equal(r.added, 2);
  assert.deepEqual(r.unsupported, ["Posts"]);
  assert.equal((await t.run("engines:list")).engines[0].keyword, "wk");
  const again = await t.run("engines:import", { mozlz4: file });
  assert.equal(again.added, 0);
  assert.equal(again.skipped.length, 2);

  const os = await t.run("engines:import", { text: '<OpenSearchDescription><ShortName>Dict</ShortName><Url type="text/html" template="https://d.test/?q={searchTerms}"/></OpenSearchDescription>' });
  assert.equal(os.format, "OpenSearch");
  assert.equal(os.added, 1);

  const exported = await t.run("engines:export");
  const fresh = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  const back = await fresh.run("engines:import", { text: exported.text });
  assert.equal(back.format, "Grove");
  assert.equal(back.added, 3);
  await assert.rejects(fresh.run("engines:import", { text: "just some text" }), /not a Grove engines file/);
  await assert.rejects(fresh.run("engines:import", { mozlz4: b64(new TextEncoder().encode("garbage garbage garbage")) }), /mozlz4/);
});

test("engines: Firefox's own list is shown with which ones Grove already has", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  t.browser.search.get = async () => [{ name: "Google", isDefault: true }, { name: "Wiki", alias: "wk", favIconUrl: "data:image/png;base64,AA" }];
  await t.run("engines:save", { name: "wiki", url: "https://w.test/%s" });
  const list = await t.run("engines:firefox");
  assert.deepEqual(list.map((e) => [e.name, e.known]), [["Google", false], ["Wiki", true]]);
});

test("engines: the address bar prefix suggests engines and opens a search", async () => {
  const t = await boot({ seed: [{ url: "https://a.test/", active: true }] });
  await t.run("engines:save", { name: "Wiki & Co", keyword: "wk", url: "https://w.test/?q=%s" });
  await t.run("engines:save", { name: "Maps", keyword: "m", url: "https://m.test/%s" });
  const ask = (text) => new Promise((resolve) => t.browser.omnibox.onInputChanged.fire(text, resolve));
  assert.deepEqual((await ask("")).map((s) => s.content), ["wk ", "m "]);
  assert.deepEqual((await ask("w")).map((s) => s.content), ["wk "]);
  assert.equal((await ask("w"))[0].description, "Wiki &amp; Co  (wk)", "the text is escaped for the address bar");
  assert.deepEqual(await ask("wk red panda"), [{ content: "wk red panda", description: "Wiki &amp; Co: red panda" }]);

  await t.browser.omnibox.onInputEntered.dispatch("wk red panda", "newForegroundTab");
  await wait(100);
  assert.equal(t.sim.byUrl("https://w.test/?q=red%20panda").length, 1);
  await t.browser.omnibox.onInputEntered.dispatch("m cafés", "currentTab");
  await wait(100);
  assert.equal(t.sim.byUrl("https://m.test/caf%C3%A9s").length, 1, "opened in the tab you are on");
  assert.equal(t.sim.byUrl("https://w.test/?q=red%20panda").length, 0, "the tab that was in front (the first search) was the one reused");
  assert.equal(t.sim.byUrl("https://a.test/").length, 1);
});

test("engines:open builds the URL from typed terms", async () => {
  const t = await boot();
  const { engine } = await t.run("engines:save", { name: "Wiki", keyword: "w", url: "https://en.wikipedia.org/?search=%s" });
  const r = await t.run("engines:open", { id: engine.id, query: "grove tabs" });
  assert.equal(r.url, "https://en.wikipedia.org/?search=grove%20tabs");
});

test("Firefox keeps keywords as “@wiki”: the @ is removed unless asked to keep it", async () => {
  const at = { ...FIREFOX, engines: FIREFOX.engines.map((e) => (e._metaData?.alias ? { ...e, _metaData: { alias: `@${e._metaData.alias}` } } : e)) };
  assert.deepEqual(fromFirefoxSettings(at).engines.map((e) => e.keyword), ["wk", "old"], "on by default");
  assert.deepEqual(fromFirefoxSettings(at, { stripAt: false }).engines.map((e) => e.keyword), ["@wk", "@old"]);
  assert.equal(fromFirefoxSettings({ engines: [{ _name: "X", _loadPath: "[user]", _metaData: { alias: "@@x" }, _urls: [{ template: "https://x.test/?q={searchTerms}" }] }] }).engines[0].keyword, "x");
  assert.equal(fromFirefoxSettings(FIREFOX, { stripAt: true }).engines[0].keyword, "wk", "keywords without one are untouched");

  const t = await boot();
  const bytes = writeMozlz4(JSON.stringify(at));
  const r = await t.run("engines:import", { mozlz4: b64(bytes) });
  assert.equal(r.added, 2);
  assert.deepEqual((await t.run("engines:list")).engines.map((e) => e.keyword), ["wk", "old"]);
  const t2 = await boot();
  await t2.run("engines:import", { mozlz4: b64(bytes), stripAt: false });
  assert.deepEqual((await t2.run("engines:list")).engines.map((e) => e.keyword), ["@wk", "@old"]);
  // the address bar can use them as typed: "gs wk pandas"
  assert.equal((await t.run("engines:open", { keyword: "wk", query: "pandas" })).url.includes("search=pandas"), true);
});
