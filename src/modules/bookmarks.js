// bookmarks: a viewer and manager for Firefox's own bookmarks. There is no second copy: what
// you see is the real bookmark tree, so nothing can drift out of step, other bookmark tools and
// Firefox sync keep working, and an edit here is an edit there.
//
// What Grove adds on top:
//   - saving tabs: a tab becomes a bookmark, a tab with children or a folder becomes a bookmark
//     FOLDER with the same shape (a bookmark tree is a tree, so the hierarchy survives). You choose
//     the folder each time (a picker in the sidebar), or set one as the default and stop being asked.
//   - opening them: a bookmark opens a tab (or switches to the tab that already shows it); a folder opens as
//     a Grove folder of "saved" tabs that are NOT loaded until you click them, so a hundred bookmarks
//     cost nothing but rows.
//   - delete with undo, and the bookmarks go into exports and backups (and come back by import).
//
// Commands (the sidebar's bookmark view uses these):
//   bookmarks:tree     {}                                  -> { roots: [simple] }
//   bookmarks:save     { ids, parentId?, windowId? }       -> { saved, folders, duplicates, skipped, parentId }
//                      (no parentId: the default folder, else Other Bookmarks)
//   bookmarks:prefs    {}                                  -> { ask, defaultId, defaultTitle, lastId }
//   bookmarks:setDefault { id, stopAsking? }               id null clears it
//   bookmarks:open     { id, windowId, mode?, here? }      mode "tab" (default) | "child" | "background"; here: only a tab of
//                      this panel counts as "already open"
//   bookmarks:openFolder { id, windowId, loaded? }         -> the Grove folder it made
//   bookmarks:create   { parentId, title, url?, index? }   -> id
//   bookmarks:update   { id, title?, url? }
//   bookmarks:move     { id, parentId, index? }            index is where it ends up among the new siblings
//   bookmarks:moveMany { ids, parentId, index? }           -> { moved, skipped } (in the order given, together)
//   bookmarks:remove   { id } or { ids }                   -> true; bookmarks:undo brings the last delete back, all of it
//   bookmarks:undo     {}                                  -> true | false
//   panel:setBookmarksFolder { id, folderId? , create? }   a panel's own bookmarks: any real folder (folderId),
//                      or a new one, Other Bookmarks / Grove / <panel name> (create); folderId null unlinks. Linking shows it.
// Events: bookmarks:changed
// Used by io.js: snapshot(), restore(snapshot)

import { uid, debounce } from "../lib/util.js";
import * as T from "../lib/tree.js";
import * as B from "../lib/bookmarks.js";

export default {
  name: "bookmarks",
  deps: ["tree", "windows", "tabs", "folders", "settings", "bridge", "panels"],

  async setup({ api, bus, commands, hooks, log, modules }) {
    const { tree, windows, tabs, settings, bridge, panels } = modules;
    const native = () => {
      if (!api.bookmarks) throw new Error("Firefox did not give Grove access to bookmarks (the extension needs the bookmarks permission)");
      return api.bookmarks;
    };

    settings.register("bookmarks", {
      ask: { type: "boolean", label: "Ask which folder to save into each time (untick to use the default folder, which you set in that dialog)", default: true },
      reuse: { type: "boolean", label: "Opening a bookmark switches to the tab that already shows it, instead of opening another", default: true },
      backup: {
        type: "select",
        label: "Bookmarks in exports and backups",
        default: "all",
        options: [["all", "All bookmarks"], ["none", "None"]],
      },
    });
    const get = (k) => settings.get("bookmarks", k);

    // Where you last saved to, and the default folder: kept apart from settings (they are folder ids of this profile).
    const PREFS = "grove:bookmarks";
    let prefs = { defaultId: null, lastId: null };
    try { prefs = { ...prefs, ...((await api.storage.local.get(PREFS))?.[PREFS] ?? {}) }; } catch { /* first run */ }
    const savePrefs = () => api.storage.local.set({ [PREFS]: prefs }).catch((e) => log.warn("bookmark choices not saved", e));
    // A folder id that is still a real, writable folder (not the root, not a bookmark), else null.
    async function folderOk(id) {
      if (!id || id === B.ROOT) return null;
      const [n] = await api.bookmarks.get(id).catch(() => []);
      return n && n.type === "folder" ? n : null;
    }

    // ---- reading ---------------------------------------------------------

    async function roots() {
      const [top] = await native().getTree();
      return (top?.children ?? []).map(B.simplify);
    }

    commands.register("bookmarks:tree", async () => ({ roots: await roots() }), { title: "Bookmarks" });

    commands.register("bookmarks:prefs", async () => {
      const def = await folderOk(prefs.defaultId);
      const last = await folderOk(prefs.lastId);
      return { ask: !!get("ask") || !def, defaultId: def?.id ?? null, defaultTitle: def?.title ?? null, lastId: last?.id ?? null };
    });

    commands.register("bookmarks:setDefault", async ({ id = null, stopAsking = false }) => {
      prefs.defaultId = id && (await folderOk(id)) ? id : null;
      await savePrefs();
      if (stopAsking && prefs.defaultId) await commands.run("settings:set", { module: "bookmarks", key: "ask", value: false });
      return true;
    });

    // ---- writing ---------------------------------------------------------

    // Make `items` under `parentId`. With `merge`, a folder that is already there (same title) is
    // filled rather than doubled, and a page already in it is not added again: doing the same thing twice
    // changes nothing. Without it everything is made exactly as given (undo).
    async function make(parentId, items, { merge = true, index = null } = {}) {
      const count = { saved: 0, folders: 0, duplicates: 0 };
      const existing = merge ? await native().getChildren(parentId).catch(() => []) : [];
      let at = index;
      for (const item of items) {
        const opts = { parentId, title: item.title ?? "" };
        if (at != null) opts.index = at;
        if (item.type === "folder") {
          const same = merge ? existing.find((e) => e.type === "folder" && e.title === item.title) : null;
          let id = same?.id;
          if (!id) {
            id = (await native().create(opts)).id;
            count.folders++;
            if (at != null) at++;
          }
          const inner = await make(id, item.children ?? [], { merge });
          count.saved += inner.saved; count.folders += inner.folders; count.duplicates += inner.duplicates;
        } else if (item.url) {
          if (merge && existing.some((e) => e.url && B.samePage(e.url, item.url))) { count.duplicates++; continue; }
          try {
            await native().create({ ...opts, url: item.url });
            count.saved++;
            if (at != null) at++;
          } catch (err) {
            log.warn("could not bookmark", item.url, err);
          }
        }
      }
      return count;
    }

    commands.register("bookmarks:save", async ({ ids = [], parentId = null, index = null, windowId = null, alone = false }) => {
      const { plan, skipped } = B.planFromTree(tree.all(), ids, { alone });
      // Where you chose, else the default folder, else Other Bookmarks. Nothing is ever made for you.
      const into = (await folderOk(parentId))?.id ?? (await folderOk(prefs.defaultId))?.id ?? B.OTHER;
      if (!plan.length || !into) {
        const out = { saved: 0, folders: 0, duplicates: 0, skipped: skipped.notes + skipped.pages, parentId: into };
        notify(windowId, skipped.notes && !skipped.pages ? "Notes are not saved to bookmarks (they stay in their folder)" : "Nothing here to bookmark");
        return out;
      }
      // Several things at once keep together, in a folder named for the moment, easy to rename or move.
      const wrapped = plan.length > 1 ? [{ type: "folder", title: `Saved ${stamp()}`, children: plan }] : plan;
      // `index` only means something in the folder you chose, not in the default one it falls back to.
      const c = await make(into, wrapped, { index: parentId && into === parentId && Number.isInteger(index) ? index : null });
      if (parentId && prefs.lastId !== into) { prefs.lastId = into; savePrefs(); }
      const out = { ...c, skipped: skipped.notes + skipped.pages, parentId: into };
      notify(windowId, summary(out, await nameOf(into)));
      return out;
    }, { title: "Bookmark" });

    const stamp = (d = new Date()) => {
      const p = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };
    const nameOf = async (id) => (await native().get(id).catch(() => [null]))?.[0]?.title || "bookmarks";
    const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    function summary({ saved, folders, duplicates, skipped }, where) {
      const parts = [];
      if (saved) parts.push(`${plural(saved, "bookmark")} saved to “${where}”`);
      else if (duplicates) parts.push(`Already bookmarked in “${where}”`);
      if (saved && duplicates) parts.push(`${duplicates} already there`);
      if (skipped) parts.push(`${plural(skipped, "item")} left out (new tabs, notes)`);
      return parts.join(" · ") || "Nothing to bookmark";
    }
    const notify = (windowId, text) => { if (windowId != null) bridge.notify(windowId, text); };

    commands.register("bookmarks:create", async ({ parentId, title, url = null, index = null }) => {
      const props = { parentId, title: String(title ?? "") };
      if (url) props.url = url;
      if (index != null) props.index = index;
      return (await native().create(props)).id;
    }, { title: "New bookmark" });

    commands.register("bookmarks:update", async ({ id, title, url }) => {
      const changes = {};
      if (title !== undefined) changes.title = String(title);
      if (url !== undefined) changes.url = String(url);
      await native().update(id, changes);
      return true;
    }, { title: "Edit bookmark" });

    commands.register("bookmarks:move", async ({ id, parentId, index }) => {
      const dest = {};
      if (parentId != null) dest.parentId = parentId;
      if (index != null) dest.index = index;
      await native().move(id, dest);
      return true;
    }, { title: "Move bookmark" });

    // Several at once: they keep their order and land together, before the first sibling at or after `index`
    // that is not itself being moved (no index: at the end). One that cannot go (a built-in folder, a folder into
    // itself) is left where it is.
    commands.register("bookmarks:moveMany", async ({ ids = [], parentId, index = null }) => {
      const want = [...new Set(ids)];
      const dest = await folderOk(parentId);
      if (!dest) return { moved: 0, skipped: want.length };
      const inside = async (id) => {
        for (let p = dest.id; p && p !== B.ROOT; p = (await native().get(p).catch(() => [null]))[0]?.parentId) if (p === id) return true;
        return false;
      };
      const movable = [];
      for (const id of want) {
        const [n] = await native().get(id).catch(() => []);
        if (n && n.parentId && n.parentId !== B.ROOT && !(await inside(id))) movable.push(id);
      }
      const set = new Set(movable);
      const kids = await native().getChildren(dest.id);
      const anchor = index == null ? null : kids.slice(Math.max(0, index)).find((k) => !set.has(k.id))?.id ?? null;
      for (const id of movable) {
        const rest = (await native().getChildren(dest.id)).filter((k) => k.id !== id);
        const at = anchor ? rest.findIndex((k) => k.id === anchor) : rest.length;
        await native().move(id, { parentId: dest.id, index: at < 0 ? rest.length : at });
      }
      return { moved: movable.length, skipped: want.length - movable.length };
    }, { title: "Move bookmarks" });

    // Deleting takes everything in a folder: keep what went so it can come back (the last delete, all of it).
    let removed = null;
    commands.register("bookmarks:remove", async ({ id, ids = null }) => {
      const list = [...new Set(ids ?? [id])].filter(Boolean);
      const nodes = [];
      for (const one of list) {
        const [node] = await native().getSubTree(one).catch(() => []);
        if (node && node.parentId && node.parentId !== B.ROOT) nodes.push(node); // a built-in folder cannot go
      }
      // What is inside another chosen folder goes with it, once.
      const chosen = new Set(nodes.map((n) => n.id));
      const inChosen = (n) => { for (let p = n.parentId; p; p = nodes.find((x) => x.id === p)?.parentId) if (chosen.has(p)) return true; return false; };
      const top = nodes.filter((n) => !inChosen(n));
      if (!top.length) return false;
      removed = top.map((n) => ({ parentId: n.parentId, index: n.index, item: B.toSnapshotItems([B.simplify(n)])[0], title: n.title })).filter((r) => r.item);
      for (const n of top) {
        if (n.type === "folder") await native().removeTree(n.id);
        else await native().remove(n.id);
      }
      return true;
    }, { title: "Delete bookmark" });

    commands.register("bookmarks:undo", async () => {
      if (!removed?.length) return false;
      // Back in the order they were, so each lands at the place it left.
      const back = [...removed].sort((a, b) => String(a.parentId).localeCompare(String(b.parentId)) || a.index - b.index);
      removed = null;
      for (const { parentId, index, item } of back) {
        try {
          await make(parentId, [item], { merge: false, index });
        } catch {
          await make(B.OTHER, [item], { merge: false }); // its folder is gone too
        }
      }
      return true;
    }, { title: "Undo delete" });

    // ---- opening ---------------------------------------------------------

    const view = (windowId) => windows.getView(windowId);

    commands.register("bookmarks:open", async ({ id, windowId, mode = "tab", here = false }) => {
      const [bm] = await native().get(id);
      if (!bm?.url) return false;
      if (mode === "tab" && get("reuse")) {
        const mine = T.visibleTo(tree.all(), windows.isPrivate(windowId));
        const panelId = view(windowId).panelId;
        const live = Object.values(mine).find((n) => n.type === "tab" && tabs.tabIdOf(n.id) != null && (!here || n.panelId === panelId) && B.samePage(n.url, bm.url));
        if (live) return commands.run("tab:activate", { id: live.id, windowId });
      }
      const props = { windowId, url: bm.url, panelId: view(windowId).panelId, active: mode !== "background" };
      if (mode === "child") props.relation = "child";
      return commands.run("tab:new", props);
    }, { title: "Open bookmark" });

    // A bookmark folder as a Grove folder of saved tabs (not loaded: clicking one opens it), kept in the
    // folder shape of the bookmarks.
    commands.register("bookmarks:openFolder", async ({ id, windowId, loaded = false }) => {
      const [node] = await native().getSubTree(id);
      if (!node || node.type !== "folder") return null;
      const toForest = (n) => (n.children ?? []).filter((c) => c.type !== "separator").flatMap((c) =>
        c.type === "folder"
          ? [{ type: "folder", name: c.title || "Folder", collapsed: false, children: toForest(c) }]
          : c.url ? [{ type: "tab", url: c.url, title: c.title || c.url, saved: true, children: [] }] : []);
      const v = view(windowId);
      const panelId = v.panelId;
      const forest = [{ type: "folder", name: node.title || "Bookmarks", collapsed: false, children: toForest(node) }];
      const priv = windows.isPrivatePanel(panelId);
      let rootId = null;
      tree.mutate((all) => {
        const start = T.childrenOf(all, null, panelId).length;
        const fresh = T.fromNested(forest, panelId, () => uid("t"));
        for (const n of Object.values(fresh)) {
          if (n.parentId === null) { n.order += start; rootId = n.id; }
          if (priv) n.private = true; // opened in a private window: it stays in memory
          all[n.id] = n;
        }
        T.normalize(all);
      }, "bookmarks-open");
      // Into the folder you have open, if you have one.
      if (rootId && v.folderId) await tree.move({ id: rootId, parentId: v.folderId, index: null });
      if (loaded && rootId) {
        const urls = T.descendantsOf(tree.all(), rootId).map((d) => tree.get(d)).filter((n) => n?.type === "tab");
        for (const n of urls) await commands.run("tab:open", { id: n.id, windowId, active: false });
      }
      return rootId;
    }, { title: "Open bookmark folder" });

    // ---- a panel's own bookmarks ------------------------------------------
    //
    // A panel can be linked to one real bookmark folder (panel.bookmarksFolder) and show its contents above its
    // tabs (panel.showBookmarks). The folder stays an ordinary Firefox folder: sync, the library and the address
    // bar see it too. Only the link lives in Grove, so it is checked against the real folders.

    // The folder named `title` directly under `parentId`, made if it is not there.
    async function childFolder(parentId, title) {
      const kids = await native().getChildren(parentId);
      const hit = kids.find((k) => k.type === "folder" && k.title === title);
      return hit?.id ?? (await native().create({ parentId, title, type: "folder" })).id;
    }

    // A folder by its place (a built-in folder and the titles below it), made if missing: how a panel's folder
    // travels in an export, since ids belong to one profile.
    async function ensureFolder(root, path) {
      if (!B.ROOT_NAMES[root] || !Array.isArray(path) || path.length > 12) return null;
      let at = root;
      for (const title of path) {
        if (typeof title !== "string") return null;
        at = await childFolder(at, title);
      }
      return at;
    }

    // The place of a folder: { root, path } (the built-in folder it is under and the titles down to it), or null.
    async function pathOf(id) {
      const path = [];
      let at = await folderOk(id);
      if (!at) return null;
      for (let guard = 0; at && guard < 40; guard++) {
        if (B.ROOT_NAMES[at.id]) return { root: at.id, path: path.reverse() };
        path.push(at.title ?? "");
        at = (await native().get(at.parentId).catch(() => [null]))[0];
      }
      return null;
    }

    async function setPanelLink(panelId, patch) {
      if (!panels.find(panelId)) return false;
      await commands.run("panel:update", { id: panelId, ...patch });
      return true;
    }

    commands.register("panel:setBookmarksFolder", async ({ id, folderId = null, create = false }) => {
      const panel = panels.find(id);
      if (!panel || panel.private) throw new Error("Private panels have no bookmarks folder");
      if (create) {
        const grove = await childFolder(B.OTHER, "Grove");
        folderId = await childFolder(grove, panel.name || "Panel");
      } else if (folderId != null && !(await folderOk(folderId))) {
        throw new Error("That bookmarks folder no longer exists");
      }
      await setPanelLink(id, { bookmarksFolder: folderId ?? null, showBookmarks: folderId != null });
      return folderId ?? null;
    }, { title: "Panel bookmarks folder" });

    // A link to a folder that is gone (deleted in Firefox, or an old backup) is dropped, so the panel does not show
    // an empty box that can never be filled.
    async function checkLinks() {
      if (!api.bookmarks) return;
      for (const p of panels.list()) {
        if (p.bookmarksFolder && !(await folderOk(p.bookmarksFolder))) await setPanelLink(p.id, { bookmarksFolder: null, showBookmarks: false });
      }
    }
    checkLinks().catch((err) => log.warn("panel bookmark folders not checked", err));

    // ---- backups ---------------------------------------------------------

    // What goes into an export: { scope, roots: [{ root, title, children }] }, or null.
    async function snapshot() {
      const scope = get("backup");
      if (scope === "none" || !api.bookmarks) return null;
      try {
        const list = await roots();
        return { scope: "all", roots: list.map((r) => ({ root: r.id, title: r.title, children: B.toSnapshotItems(r.children) })) };
      } catch (err) {
        log.warn("bookmarks left out of the export", err);
        return null;
      }
    }

    // Put an export's bookmarks back. Nothing is removed or replaced: folders that are there are
    // filled in, pages already in them are skipped, so importing twice changes nothing.
    async function restore(data) {
      const out = { saved: 0, folders: 0, duplicates: 0 };
      if (!data || !Array.isArray(data.roots) || !api.bookmarks) return out;
      for (const r of data.roots) {
        const items = B.cleanSnapshotItems(r?.children);
        if (!items.length) continue;
        const home = await native().get(String(r.root ?? "")).then((x) => x?.[0]?.id, () => null);
        const c = await make(home ?? B.OTHER, items);
        out.saved += c.saved; out.folders += c.folders; out.duplicates += c.duplicates;
      }
      return out;
    }

    // ---- change notices --------------------------------------------------

    const changed = debounce(() => {
      bus.emit("bookmarks:changed", {});
      checkLinks().catch(() => {});
    }, 100);
    const listen = [];
    for (const ev of ["onCreated", "onRemoved", "onChanged", "onMoved"]) {
      const target = api.bookmarks?.[ev];
      if (target) { target.addListener(changed); listen.push(target); }
    }

    // ---- menus -----------------------------------------------------------

    const few = (n) => (n === 1 ? "" : `s`);
    // The save entries for a menu: one that asks where (a picker), or, once a default is set and asking is off,
    // one that saves straight there and one that asks.
    async function saveItems(id, what, ids, more = {}) {
      const def = await folderOk(prefs.defaultId);
      const last = await folderOk(prefs.lastId);
      const initial = def?.id ?? last?.id ?? B.OTHER;
      const asks = { id: `${id}-pick`, ui: "bookmark", args: { ids, ...more }, initial, count: ids.length, withWindow: true };
      if (get("ask") || !def) return [{ ...asks, label: `${what}…` }];
      return [
        { id, label: `${what} to “${def.title || "Untitled"}”`, command: "bookmarks:save", args: { ids, parentId: def.id, ...more }, withWindow: true },
        { ...asks, label: `${what} to…` },
      ];
    }
    const placed = (items, entries, beforeId) => {
      const at = items.findIndex((i) => i.id === beforeId);
      return at < 0 ? [...items, ...entries] : [...items.slice(0, at), ...entries, ...items.slice(at)];
    };

    hooks.tap("ui:menu", async (items, { node, selection }) => {
      if (!api.bookmarks) return items;
      const all = tree.all();
      if (selection) {
        const picked = selection.filter((i) => all[i] && all[i].type !== "note");
        if (!picked.length) return items;
        return placed(items, await saveItems("bm-save-sel", `Bookmark ${picked.length} item${few(picked.length)}`, selection), "sel-sep2");
      }
      if (!node || node.type === "note") return items;
      const below = T.descendantsOf(all, node.id).length;
      const what = node.type === "folder" ? "Save folder to bookmarks" : below ? "Bookmark tab and children" : "Bookmark tab";
      // Next to the other things you do with a tab, before the separator that leads to closing it.
      // A tab with tabs under it can also be saved by itself.
      const alone = node.type === "tab" && below ? await saveItems("bm-save-one", "Bookmark tab", [node.id], { alone: true }) : [];
      return placed(items, [...alone, ...(await saveItems("bm-save", what, [node.id]))], "sep3");
    }, { priority: 60 });

    return {
      exports: { snapshot, restore, make, roots, pathOf, ensureFolder },
      teardown() {
        changed.cancel();
        for (const t of listen) t.removeListener?.(changed);
      },
    };
  },
};
