// Earlier searches, gone through as in vim: Up and Down recall those that begin with what you had typed.
//
//   remember(list, text)             -> a new list, oldest first, with `text` last and once
//   recall(list, typed, at, dir)     -> { at, text }: from position `at` (list.length: what you typed), the next
//                                       older (dir -1) or newer (dir 1) entry beginning with `typed`
//   createHistory(key)               the above, kept in the add-on's storage under `key` (not in private windows,
//                                    whose searches stay in memory and are gone with the window)

export const MAX_HISTORY = 50;

export function remember(list, text, max = MAX_HISTORY) {
  return text ? [...list.filter((x) => x !== text), text].slice(-max) : list;
}

export function recall(list, typed, at, dir) {
  for (let i = at + dir; i >= 0 && i < list.length; i += dir) if (list[i].startsWith(typed) && list[i] !== typed) return { at: i, text: list[i] };
  if (dir > 0) return { at: list.length, text: typed };
  return { at, text: list[at] ?? typed }; // nothing older: stay
}

export function createHistory(key) {
  const api = globalThis.browser;
  const keep = () => !api?.extension?.inIncognitoContext && api?.storage?.local;
  let list = [];
  let at = 0;
  let typed = "";
  const read = async () => {
    const stored = keep() ? (await api.storage.local.get(key))[key] : null;
    return Array.isArray(stored) ? stored.filter((x) => typeof x === "string") : null;
  };
  const rewind = (text = "") => {
    typed = text;
    at = list.length;
  };
  return {
    // Fetch what other windows have added; `typed` starts the recall over.
    async load() {
      const stored = await read().catch(() => null);
      if (stored) list = stored;
      rewind(typed);
    },
    rewind, // call when the text is typed (not recalled)
    go(dir) {
      const next = recall(list, typed, at, dir);
      at = next.at;
      return next.text;
    },
    last: () => list.at(-1) ?? "",
    async add(text) {
      list = remember(list, text);
      rewind();
      if (!keep()) return;
      const stored = await read().catch(() => null);
      list = remember(stored ?? list, text);
      rewind();
      await api.storage.local.set({ [key]: list }).catch(() => {});
    },
  };
}
