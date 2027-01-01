// The search box: what a line typed into it means. Pure, so it can be tested.
//
//   interpret(text, engines, chosenId, { atEnd }) -> null (nothing typed) | { kind, label, query, url, engine }
//        kind "url"      an http(s) address: opened as it is
//             "engine"   one of your engines: by the keyword the text starts with, else the one chosen in settings
//             "default"  Firefox's default engine (url null: only Firefox can run that search)
//   offers(text, engines)    the engines to suggest while the keyword is being typed (all of them; the list scrolls)
//   complete(text, engines)  Tab: finish the keyword
//   wantsPages(text, engines) whether bookmarks and history go with this line: not once an engine is named
//
// "gs wk pandas" means the same as in the address bar: the engine "wk". After "gs", and while completing, an "@"
// in front of a keyword does not count ("gs youtube", or "yout" and Tab, find "@youtube"). Without "gs" a keyword
// has to be typed as it is, so that an ordinary search starting with that word stays an ordinary search.
//
// With atEnd, "gs wk" also means the engine at the end of the line: "red panda gs wk". Only with the "gs", and only
// if an engine has that keyword; otherwise the words are searched as they are. A "gs keyword" at the start wins.

import { matchKeyword, buildUrl, stripAtSign } from "./engines.js";

const GS = /^\s*gs\s+/i;
const TAIL = /^([\s\S]*\S)\s+gs\s+(\S+)\s*$/i; // words, "gs", keyword
const TAIL_SO_FAR = /^([\s\S]*?\S\s+gs\s+)(\S*)$/i; // the same while the keyword is being typed

function atTheEnd(t, engines) {
  const m = t.match(TAIL);
  const hit = m && matchKeyword(engines, m[2], { loose: true });
  return hit ? { engine: hit.engine, query: m[1] } : null;
}

export function interpret(text, engines = [], chosenId = "", { atEnd = true } = {}) {
  let t = String(text ?? "").trim();
  if (!t) return null;
  if (/^https?:\/\/\S+$/i.test(t)) return { kind: "url", query: t, url: t, engine: null, label: "Open this address" };
  let m = null;
  const rest = GS.test(t) ? t.replace(GS, "") : null;
  if (rest != null) {
    m = matchKeyword(engines, rest, { loose: true });
    // An engine of your own may have the keyword "gs": then "gs" is only the prefix when an engine follows it.
    if (m || !matchKeyword(engines, "gs", { loose: true })) t = rest;
  }
  if (!m && atEnd) m = atTheEnd(t, engines);
  m ??= matchKeyword(engines, t);
  const engine = m?.engine ?? engines.find((e) => e.id === chosenId);
  if (!engine) return { kind: "default", query: t, url: null, engine: null, label: "Firefox's default engine" };
  const query = m ? m.query : t;
  return { kind: "engine", engine, query, url: buildUrl(engine, query), label: query ? engine.name : `${engine.name}: type your search` };
}

export function wantsPages(text, engines = [], { atEnd = true } = {}) {
  const t = String(text ?? "").replace(/^\s+/, "");
  if (!t || GS.test(t)) return false;
  if (atEnd) {
    const at = keywordSoFar(t, { atEnd });
    if (atTheEnd(t, engines) || (at?.tail && matching(engines, at.word).byKeyword.length)) return false;
  }
  return !(/\s/.test(t) && matchKeyword(engines, t));
}

// The keyword being typed: the first word while it is still the only one (a "gs" in front aside), or, with atEnd,
// the word after a "gs" further along. { head, word, tail } or null.
function keywordSoFar(text, { atEnd = true } = {}) {
  const raw = String(text ?? "");
  const head = raw.match(GS)?.[0] ?? "";
  const word = raw.slice(head.length);
  if (!/\s/.test(word)) return { head, word: word.toLowerCase(), tail: false };
  const end = atEnd ? raw.match(TAIL_SO_FAR) : null;
  return end ? { head: end[1], word: end[2].toLowerCase(), tail: true } : null;
}

// The line with `keyword` in the place of the word being typed (the drop-down's list, clicked).
export function withKeyword(text, keyword, opts) {
  return `${keywordSoFar(text, opts)?.head ?? ""}${keyword} `;
}

// Keywords that begin with the word come first, then engines whose name has it.
function matching(engines, word) {
  const bare = stripAtSign(word);
  const byKeyword = engines.filter((e) => e.keyword && stripAtSign(e.keyword).startsWith(bare));
  const byName = engines.filter((e) => !byKeyword.includes(e) && (bare ? e.name.toLowerCase().includes(bare) : !e.keyword));
  return { byKeyword, byName };
}

// keywordsOnly: leave out the engines that only have the word somewhere in their name (when there is other
// suggesting to do, they would be in its way).
export function offers(text, engines = [], { keywordsOnly = false, atEnd = true } = {}) {
  const at = keywordSoFar(text, { atEnd });
  if (!at) return [];
  const { byKeyword, byName } = matching(engines, at.word);
  return keywordsOnly ? byKeyword : [...byKeyword, ...byName];
}

const shared = (words) => words.reduce((a, b) => {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return a.slice(0, n);
});

export function complete(text, engines = [], { atEnd = true } = {}) {
  const at = keywordSoFar(text, { atEnd });
  if (!at?.word) return text;
  const { byKeyword, byName } = matching(engines, at.word);
  // By keyword if any begins so; else by name ("yout" for an engine called YouTube whose keyword is "yt").
  const found = byKeyword.length ? byKeyword : byName.filter((e) => e.keyword);
  if (!found.length) return text;
  if (found.length === 1 || found.some((e) => e.keyword === at.word)) {
    return `${at.head}${(found.find((e) => e.keyword === at.word) ?? found[0]).keyword} `;
  }
  if (!byKeyword.length) return text;
  // Several: as far as they agree.
  const common = shared(found.map((e) => stripAtSign(e.keyword)));
  if (common.length <= stripAtSign(at.word).length) return text;
  return `${at.head}${found.every((e) => e.keyword.startsWith("@")) ? "@" : ""}${common}`;
}
