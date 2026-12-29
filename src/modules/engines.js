// engines: your own search engines (a name, a keyword, an address with %s), kept by Grove.
//
// Firefox gives extensions no way to read the address of a search engine you added, nor to add, change or
// remove one (the search API can list names and run a search, nothing more). So Grove keeps its own list. It can
// be filled from Firefox's own file (search.json.mozlz4 in your profile folder), from OpenSearch files, by hand,
// or from a Grove backup; it travels in Grove's exports and automatic backups; and it can be exported alone.
//
// Where the engines are used:
//   address bar   type  gs <keyword> <terms>   ("gs" is Grove's keyword; the engine's keyword follows, "@" or not)
//   search box    modules/quicksearch.js (it takes "gs <keyword> <terms>" too)
//   dropped text  with the engine chosen in settings, or by a keyword at the start of the text (if switched on)
//   other modules `modules.engines.resolve(text)` and `.urlFor(id|keyword, query)`
//
// This module depends on nothing but settings. It reaches the rest of Grove through commands (tab:openUrls) and
// hooks: it taps "search:query" (dropped text) and "io:export" / "io:import" (backups). Delete its line from
// modules/index.js, the "omnibox" key from the manifest and its options section, and Grove runs without it.
//
// Commands:
//   engines:list                                  -> { engines, dropEngine }
//   engines:save    { id?, name, keyword, url, icon? }  -> { engine }   (an id updates, none adds)
//   engines:delete  { id }                        -> { removed }
//   engines:move    { id, to }                    -> { moved }
//   engines:setDrop { id }                        -> { dropEngine }      ("" = Firefox's default engine)
//   engines:open    { id | keyword, query, windowId?, panelId?, disposition? } -> { opened, url }
//   engines:export                                -> { filename, mime, text }
//   engines:import  { text? | mozlz4?, mode?: "merge"|"replace", all?, stripAt? } -> { added, skipped, unsupported, format }
//                   stripAt (default true): a Firefox file keeps "@wiki"; the keyword becomes "wiki"
//   engines:firefox                               -> [{ name, alias, favIconUrl, isDefault, known }]  Firefox's own list

import { uid } from "../lib/util.js";
import { readMozlz4, bytesFromBase64 } from "../lib/mozlz4.js";
import {
  MAX_ENGINES, validateEngine, buildUrl, matchKeyword, mergeEngines, sameName,
  fromGroveJson, fromFirefoxSettings, fromOpenSearch, sniff, toGroveJson, stripAtSign,
} from "../lib/engines.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export default {
  name: "engines",
  deps: ["settings"],

  setup({ api, commands, hooks, store, log, modules }) {
    const { settings } = modules;
    store.defaults("engines", { list: [], dropEngine: "" });

    settings.register("engines", {
      keywordsInDrops: {
        type: "boolean",
        label: "Dropped text that starts with one of your keywords (“wk pandas”) searches with that engine",
        default: false,
      },
    });

    const data = () => store.get("engines");
    const list = () => data().list;
    const byRef = (ref) => list().find((e) => e.id === ref || (ref && e.keyword === String(ref).toLowerCase()));
    const save = () => store.set("engines", data());

    // ---- the list ------------------------------------------------------------------------------

    commands.register("engines:list", () => ({ engines: list(), dropEngine: data().dropEngine }), { title: "Search engines" });

    commands.register("engines:save", ({ id = null, ...fields }) => {
      const v = validateEngine(fields);
      if (v.error) throw new Error(v.error);
      const e = v.engine;
      const others = list().filter((x) => x.id !== id);
      if (others.some((x) => sameName(x.name, e.name))) throw new Error(`There is already an engine called “${e.name}”.`);
      if (e.keyword && others.some((x) => x.keyword === e.keyword)) throw new Error(`The keyword “${e.keyword}” is used by another engine.`);
      const d = data();
      let engine;
      if (id) {
        engine = d.list.find((x) => x.id === id);
        if (!engine) throw new Error("That engine no longer exists.");
        Object.assign(engine, e);
      } else {
        if (d.list.length >= MAX_ENGINES) throw new Error(`Up to ${MAX_ENGINES} engines.`);
        engine = { id: uid("e"), ...e };
        d.list.push(engine);
      }
      save();
      return { engine };
    }, { title: "Save a search engine" });

    commands.register("engines:delete", ({ id }) => {
      const d = data();
      const before = d.list.length;
      d.list = d.list.filter((e) => e.id !== id);
      if (d.dropEngine === id) d.dropEngine = "";
      save();
      return { removed: before - d.list.length };
    }, { title: "Delete a search engine" });

    commands.register("engines:move", ({ id, to }) => {
      const d = data();
      const from = d.list.findIndex((e) => e.id === id);
      if (from < 0) return { moved: false };
      const [e] = d.list.splice(from, 1);
      d.list.splice(Math.max(0, Math.min(d.list.length, Number(to) || 0)), 0, e);
      save();
      return { moved: true };
    }, { title: "Reorder search engines" });

    commands.register("engines:setDrop", ({ id = "" }) => {
      if (id && !byRef(id)) throw new Error("That engine no longer exists.");
      const d = data();
      d.dropEngine = id ? byRef(id).id : "";
      save();
      return { dropEngine: d.dropEngine };
    }, { title: "Engine for dropped text" });

    // ---- using them ----------------------------------------------------------------------------

    const resolve = (text) => matchKeyword(list(), text);
    const urlFor = (ref, query) => { const e = byRef(ref); return e ? buildUrl(e, query) : null; };

    commands.register("engines:open", async ({ id = null, keyword = null, query = "", windowId = null, panelId = null, disposition = "newForegroundTab" }) => {
      const e = byRef(id ?? keyword);
      if (!e) throw new Error("No such search engine.");
      const url = buildUrl(e, query);
      await openUrl(url, windowId, disposition, panelId);
      return { opened: 1, url };
    }, { title: "Search with an engine" });

    async function openUrl(url, windowId, disposition, panelId = null) {
      if (disposition === "currentTab") {
        const wid = windowId ?? (await api.windows.getLastFocused().catch(() => null))?.id;
        const [tab] = wid != null ? await api.tabs.query({ active: true, windowId: wid }) : [];
        if (tab) return void (await api.tabs.update(tab.id, { url }));
      }
      await commands.run("tab:openUrls", { urls: [url], ...(windowId != null ? { windowId } : {}), ...(panelId ? { panelId } : {}) });
    }

    // Dropped text (see tabs.js): the engine from the settings, or a keyword at the start of the text.
    hooks.tap("search:query", (value) => {
      if (value.url) return;
      if (settings.get("engines", "keywordsInDrops")) {
        const m = resolve(value.query);
        if (m?.query) return { ...value, url: buildUrl(m.engine, m.query) };
      }
      const chosen = data().dropEngine && byRef(data().dropEngine);
      if (chosen) return { ...value, url: buildUrl(chosen, value.query) };
    });

    // The address bar: "gs wk pandas".
    const omnibox = api.omnibox;
    if (omnibox?.onInputEntered) {
      omnibox.setDefaultSuggestion?.({ description: "Search with one of your Grove engines: type its keyword, then your terms" });
      omnibox.onInputChanged.addListener((text, suggest) => {
        const m = matchKeyword(list(), text, { loose: true });
        if (m) {
          suggest([{ content: `${m.engine.keyword} ${m.query}`.trim(), description: esc(`${m.engine.name}${m.query ? `: ${m.query}` : ""}`) }]);
          return;
        }
        const word = text.trim().toLowerCase();
        suggest(list()
          .filter((e) => !word || stripAtSign(e.keyword).startsWith(stripAtSign(word)) || e.name.toLowerCase().includes(word))
          .slice(0, 8)
          .map((e) => ({ content: `${e.keyword || e.name} `, description: esc(`${e.name}${e.keyword ? `  (${e.keyword})` : ""}`) })));
      });
      omnibox.onInputEntered.addListener(async (text, disposition) => {
        const m = matchKeyword(list(), text, { loose: true });
        const fallback = data().dropEngine && byRef(data().dropEngine);
        const target = m ?? (fallback && text.trim() ? { engine: fallback, query: text.trim() } : null);
        if (!target) return;
        try {
          await openUrl(buildUrl(target.engine, target.query), null, disposition);
        } catch (err) {
          log.warn("could not open the search", err);
        }
      });
    }

    // ---- backup, import, export --------------------------------------------------------------

    // Part of a full Grove export (and so of the automatic backups).
    hooks.tap("io:export", (payload) => {
      const d = data();
      if (!d.list.length) return;
      payload.engines = { list: d.list.map(({ id, name, keyword, url, icon }) => ({ id, name, keyword, url, icon })), dropEngine: d.dropEngine };
      return payload;
    });
    hooks.tap("io:import", (payload, { mode, report }) => {
      const inc = payload?.engines;
      if (!inc || !Array.isArray(inc.list)) return;
      const d = data();
      const wasId = (id) => inc.list.find((e) => e.id === id);
      if (mode === "replace") d.list = [];
      const merged = mergeEngines(d.list, inc.list, () => uid("e"));
      d.list = merged.engines;
      // The engine chosen for drops follows by name when it was added here.
      if (inc.dropEngine && wasId(inc.dropEngine) && (mode === "replace" || !d.dropEngine)) {
        d.dropEngine = d.list.find((e) => sameName(e.name, wasId(inc.dropEngine).name))?.id ?? d.dropEngine;
      }
      save();
      report.engines = { added: merged.added, skipped: merged.skipped.length };
    });

    commands.register("engines:export", () => ({
      filename: `grove-search-engines-${new Date().toISOString().slice(0, 10)}.json`,
      mime: "application/json",
      text: JSON.stringify(toGroveJson(list()), null, 2),
    }), { title: "Export search engines" });

    // text: Grove JSON, Firefox's settings JSON or an OpenSearch file. mozlz4: Firefox's search.json.mozlz4, as base64.
    commands.register("engines:import", ({ text = null, mozlz4 = null, mode = "merge", all = false, stripAt = true }) => {
      let incoming;
      let unsupported = [];
      let format;
      if (mozlz4 != null) {
        text = readMozlz4(bytesFromBase64(mozlz4));
      }
      const kind = sniff(text);
      if (kind === "grove") { incoming = fromGroveJson(JSON.parse(text)); format = "Grove"; }
      else if (kind === "firefox") { ({ engines: incoming, unsupported } = fromFirefoxSettings(JSON.parse(text), { all, stripAt })); format = "Firefox"; }
      else if (kind === "opensearch") { incoming = fromOpenSearch(text); format = "OpenSearch"; }
      else throw new Error("This file is not a Grove engines file, Firefox's search.json.mozlz4, or an OpenSearch description.");
      const d = data();
      if (mode === "replace") { d.list = []; d.dropEngine = ""; }
      const merged = mergeEngines(d.list, incoming, () => uid("e"));
      d.list = merged.engines;
      save();
      return { added: merged.added, skipped: merged.skipped, unsupported, format, found: incoming.length };
    }, { title: "Import search engines" });

    // What Firefox itself lists (names, keywords, icons; never the addresses), and which of those Grove has.
    commands.register("engines:firefox", async () => {
      if (!api.search?.get) return [];
      const native = await api.search.get().catch(() => []);
      return native.map((e) => ({
        name: e.name, alias: e.alias ?? "", favIconUrl: e.favIconUrl ?? "", isDefault: !!e.isDefault,
        known: list().some((x) => sameName(x.name, e.name)),
      }));
    }, { title: "Firefox's own search engines" });

    return { exports: { resolve, urlFor, list } };
  },
};
