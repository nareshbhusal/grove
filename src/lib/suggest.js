// What the search box offers while you type, from your bookmarks and history. Pure, so it can be tested.
//
//   suggest(text, { bookmarks, history }, now, limit) -> [{ url, title, bookmark }]  best first
//
// Every word typed has to be in the address or the title. A site whose name begins with a word comes first, then
// words that begin one; bookmarks, pages you go to often or typed the address of, and recent ones count for more.

const DAY = 24 * 60 * 60 * 1000;
const openable = (url) => /^https?:\/\//i.test(url ?? "");
const bare = (url) => url.replace(/^https?:\/\/(www\.)?/i, "").toLowerCase();

export function wordsOf(text) {
  return String(text ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
}

const startsAWord = (hay, word) => {
  for (let at = hay.indexOf(word); at >= 0; at = hay.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(hay[at - 1])) return true;
  }
  return false;
};

function score(item, words, now) {
  const address = bare(item.url);
  const title = item.title.toLowerCase();
  let points = 0;
  for (const w of words) {
    if (!title.includes(w) && !item.url.toLowerCase().includes(w)) return null;
    if (address.startsWith(w)) points += 100;
    else if (startsAWord(title, w) || startsAWord(address, w)) points += 40;
    else points += 10;
  }
  if (item.bookmark) points += 30;
  points += Math.min(60, Math.log2(1 + item.visits) * 10) + Math.min(4, item.typed) * 15;
  const age = item.last ? now - item.last : Infinity;
  points += age < DAY ? 30 : age < 7 * DAY ? 20 : age < 30 * DAY ? 10 : 0;
  return points - Math.min(8, address.length / 30); // a site's front page before the pages inside it
}

export function suggest(text, { bookmarks = [], history = [] } = {}, now = Date.now(), limit = 8) {
  const words = wordsOf(text);
  if (!words.length) return [];
  const byPage = new Map();
  const take = (entry, bookmark) => {
    if (!openable(entry.url)) return;
    const key = entry.url.replace(/\/$/, "");
    const item = byPage.get(key) ?? { url: entry.url, title: "", bookmark: false, visits: 0, typed: 0, last: 0 };
    // The name you gave a bookmark wins over the page's own title.
    if (entry.title && (bookmark || !item.title)) item.title = entry.title;
    item.bookmark ||= bookmark;
    item.visits = Math.max(item.visits, entry.visitCount ?? 0);
    item.typed = Math.max(item.typed, entry.typedCount ?? 0);
    item.last = Math.max(item.last, entry.lastVisitTime ?? 0);
    byPage.set(key, item);
  };
  for (const h of history) take(h, false);
  for (const b of bookmarks) take(b, true);
  return [...byPage.values()]
    .map((item) => ({ item, points: score(item, words, now) }))
    .filter((x) => x.points != null)
    .sort((a, b) => b.points - a.points)
    .slice(0, limit)
    .map(({ item }) => ({ url: item.url, title: item.title, bookmark: item.bookmark }));
}
