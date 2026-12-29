// Search engines: the pure parts (no browser, no storage), so they can be tested alone.
//
// An engine is { id, name, keyword, url, icon }:
//   name     what it is called (unique, ignoring case)
//   keyword  the word that picks it ("wk pandas"); optional, no spaces, unique, lower case
//   url      an http(s) address holding %s where the search terms go
//   icon     a data: or http(s) address, or ""
//
// Where engines come from:
//   Grove's own JSON            { "groveEngines": 1, "engines": [...] }
//   Firefox's profile file      search.json.mozlz4, once unpacked (readMozlz4): the engines you added yourself
//   an OpenSearch description   <OpenSearchDescription> XML, which a site offers or an export tool writes

export const MAX_ENGINES = 500;
export const FORMAT = 1;

const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();

// Firefox and OpenSearch write {searchTerms}; people write %s. Stored as %s.
export function normalizeUrl(input) {
  let url = String(input ?? "").trim();
  url = url.replace(/\{searchTerms\??\}/g, "%s").replace(/%S/g, "%s");
  url = url.replace(/\{(?:inputEncoding|outputEncoding)\??\}/g, "UTF-8").replace(/\{(?:language|moz:[a-zA-Z]+)\??\}/g, "");
  return url;
}

export function validateEngine(e) {
  const name = clean(e?.name).slice(0, 80);
  if (!name) return { error: "An engine needs a name." };
  const keyword = clean(e?.keyword).toLowerCase();
  if (/\s/.test(keyword)) return { error: "A keyword is one word, with no spaces." };
  if (keyword.length > 24) return { error: "A keyword can be up to 24 characters." };
  const url = normalizeUrl(e?.url);
  if (!/^https?:\/\//i.test(url)) return { error: "The address must start with http:// or https://" };
  if (!url.includes("%s")) return { error: "The address must contain %s where the search terms go." };
  try {
    new URL(url.replace(/%s/g, "x"));
  } catch {
    return { error: "That does not look like a web address." };
  }
  const icon = String(e?.icon ?? "").trim();
  const okIcon = !icon || /^https?:\/\//i.test(icon) || (/^data:image\//i.test(icon) && icon.length <= 64 * 1024);
  return { engine: { name, keyword, url, icon: okIcon ? icon : "" } };
}

// The address to open for these search terms.
export function buildUrl(engine, query) {
  return engine.url.replace(/%s/g, encodeURIComponent(String(query ?? "").trim()));
}

// "wk pandas" -> { engine, query: "pandas" } when "wk" is an engine's keyword; null when it is not.
// A keyword alone ("wk") means the engine's own home: query "".
// `loose`: an "@" in front of either one does not count ("wk" finds "@wk"). For where it is clear an engine is meant.
export function matchKeyword(engines, text, { loose = false } = {}) {
  const m = String(text ?? "").trim().match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const engine = engines.find((e) => e.keyword && e.keyword === word)
    ?? (loose ? engines.find((e) => e.keyword && stripAtSign(e.keyword) === stripAtSign(word)) : undefined);
  return engine ? { engine, query: (m[2] ?? "").trim() } : null;
}

// Names that are already taken, case aside; keywords the same.
export const sameName = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

// Add `incoming` to `existing` without touching what is there. An engine counts as already present
// when its name, its keyword or its address matches one. -> { engines, added, skipped: [{ name, why }] }
export function mergeEngines(existing, incoming, makeId) {
  const out = existing.map((e) => ({ ...e }));
  const skipped = [];
  let added = 0;
  for (const raw of incoming) {
    const v = validateEngine(raw);
    if (v.error) { skipped.push({ name: clean(raw?.name) || "(no name)", why: v.error }); continue; }
    const e = v.engine;
    const clash = out.find((x) => sameName(x.name, e.name) || x.url === e.url || (e.keyword && x.keyword === e.keyword));
    if (clash) { skipped.push({ name: e.name, why: `already there as “${clash.name}”` }); continue; }
    if (out.length >= MAX_ENGINES) { skipped.push({ name: e.name, why: "too many engines" }); continue; }
    out.push({ id: makeId(), ...e });
    added++;
  }
  return { engines: out, added, skipped };
}

// ---- readers -------------------------------------------------------------------------------------

export function fromGroveJson(data) {
  if (!data || typeof data !== "object" || data.groveEngines == null) throw new Error("Not a Grove search engines file");
  if (data.groveEngines > FORMAT) throw new Error("This file was made by a newer version of Grove");
  return (Array.isArray(data.engines) ? data.engines : []).map(({ name, keyword, url, icon }) => ({ name, keyword, url, icon }));
}

// Firefox keeps a keyword with the "@" the address bar wants in front of it ("@wiki"); Grove's keywords are plain words.
export const stripAtSign = (keyword) => String(keyword ?? "").replace(/^@+/, "");

// Firefox's search.json.mozlz4, unpacked and parsed. Only engines you added yourself are taken
// (not the ones Firefox ships or an add-on or policy provides) unless `all`.
// `stripAt` (default on) drops the "@" in front of each keyword.
// -> { engines, unsupported: [name] }   (an engine that searches by POST cannot be opened as a link)
export function fromFirefoxSettings(data, { all = false, stripAt = true } = {}) {
  const list = Array.isArray(data?.engines) ? data.engines : null;
  if (!list) throw new Error("This does not look like Firefox's search settings (no engines in it)");
  const engines = [];
  const unsupported = [];
  for (const e of list) {
    const name = clean(e._name ?? e.name);
    if (!name || e.hidden === true) continue; // hidden: removed by the user, still in the file
    const loadPath = String(e._loadPath ?? "");
    const builtIn = e._isAppProvided === true || /^\[(app|policy|distribution)\]/i.test(loadPath) || /^\[addon\]/i.test(loadPath);
    if (builtIn && !all) continue;
    const urls = Array.isArray(e._urls) ? e._urls : [];
    const page = urls.find((u) => !u.type || /^text\/html/i.test(u.type)) ?? urls.find((u) => !/suggest/i.test(u.type ?? ""));
    if (!page?.template) continue;
    if (String(page.method ?? "GET").toUpperCase() === "POST") { unsupported.push(name); continue; }
    let url = String(page.template);
    const params = (Array.isArray(page.params) ? page.params : []).filter((p) => p?.name && (p.value != null || p.mozparam));
    if (params.length) {
      const q = params.map((p) => `${encodeURIComponent(p.name)}=${String(p.value ?? "").replace(/\{searchTerms\??\}/g, "%s")}`).join("&");
      url += (url.includes("?") ? "&" : "?") + q;
    }
    let keyword = clean(e._metaData?.alias ?? e.alias ?? (Array.isArray(e.aliases) ? e.aliases[0] : "")).toLowerCase().replace(/\s+/g, "");
    if (stripAt) keyword = stripAtSign(keyword);
    const mapped = e._iconMapObj && typeof e._iconMapObj === "object" ? Object.values(e._iconMapObj).find((v) => typeof v === "string") : "";
    const icon = typeof e._iconURL === "string" ? e._iconURL : typeof e.iconURL === "string" ? e.iconURL : mapped || "";
    engines.push({ name, keyword, url, icon });
  }
  return { engines, unsupported };
}

const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))?.slice(1).find((x) => x != null);
const unxml = (s) => String(s ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export function fromOpenSearch(xml) {
  const text = String(xml ?? "");
  if (!/<OpenSearchDescription\b/i.test(text)) throw new Error("This is not an OpenSearch description");
  const name = clean(unxml(text.match(/<(?:\w+:)?ShortName>([\s\S]*?)<\/(?:\w+:)?ShortName>/i)?.[1]));
  const urlTags = text.match(/<(?:\w+:)?Url\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:\w+:)?Url>)/gi) ?? [];
  const page = urlTags.find((t) => /type\s*=\s*["']text\/html/i.test(t)) ?? urlTags.find((t) => !/suggest/i.test(t));
  if (!page) throw new Error("This OpenSearch description has no search address");
  if (/method\s*=\s*["']post/i.test(page)) throw new Error("This engine searches by POST, which cannot be opened as a link");
  let url = unxml(attr(page, "template") ?? "");
  const params = [...page.matchAll(/<(?:\w+:)?Param\b[^>]*>/gi)].map((m) => [attr(m[0], "name"), attr(m[0], "value")]).filter(([n, v]) => n && v != null);
  if (params.length) url += (url.includes("?") ? "&" : "?") + params.map(([n, v]) => `${encodeURIComponent(unxml(n))}=${unxml(v)}`).join("&");
  const iconTag = text.match(/<(?:\w+:)?Image\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Image>/i);
  return [{ name, keyword: "", url, icon: clean(unxml(iconTag?.[1])) }];
}

// What kind of text is this? -> "grove" | "firefox" | "opensearch" | null
export function sniff(text) {
  const t = String(text ?? "").trimStart();
  if (t.startsWith("<")) return /<OpenSearchDescription\b/i.test(t) ? "opensearch" : null;
  try {
    const data = JSON.parse(t);
    if (data?.groveEngines != null) return "grove";
    if (Array.isArray(data?.engines)) return "firefox";
  } catch { /* not JSON */ }
  return null;
}

export function toGroveJson(engines) {
  return { groveEngines: FORMAT, exportedAt: new Date().toISOString(), engines: engines.map(({ name, keyword, url, icon }) => ({ name, keyword, url, icon })) };
}
