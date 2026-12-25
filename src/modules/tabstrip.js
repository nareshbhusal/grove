// tabstrip: keep Firefox's own tab order the same as the sidebar, read top to bottom.
//
// Alt+1…Alt+8 (Alt+9: the last), Ctrl+PageUp/PageDown and the like are Firefox's own keys: they count the tabs in Firefox's
// strip, shown or styled away, which knows nothing of the tree. So the strip is put in the order of the rows you see: the
// tree as if it had no branches (a tab, then everything under it, then its next sibling). Folders and notes are not tabs
// and take no number. Tabs folded away come after the rows that show, so they use up no numbers, and so do tabs that are
// not loaded if the setting countUnloaded is off. Pinned tabs stay first, as Firefox insists. Tabs of other panels, and
// outside a folder you are in, are hidden, so the keys do not count them.
//
// Only tabs out of place are moved (the longest run already in order stays put). A tab in a split view or in one of
// Firefox's own tab groups is never moved: moving it could take it apart.

const QUIET_MS = 250; // let a burst of changes (a restore, a drag of a subtree) finish first
const MAX_WAIT_MS = 1500; // ...but changes that never stop must not put it off for ever
const inSet = (id) => id != null && id !== -1; // Firefox's way of saying "in a split view" or "in a group"

// Which of `ids`, in their present order, already follow `rank`: the longest increasing run. They need not move.
export function steady(ids, rank) {
  const ends = []; // ends[n] = index into ids of the smallest last element of a run of length n+1
  const back = [];
  ids.forEach((id, i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rank.get(ids[ends[mid]]) < rank.get(id)) lo = mid + 1;
      else hi = mid;
    }
    back[i] = lo ? ends[lo - 1] : -1;
    ends[lo] = i;
  });
  const keep = new Set();
  for (let i = ends.length ? ends[ends.length - 1] : -1; i >= 0; i = back[i]) keep.add(ids[i]);
  return keep;
}

// Every node of the tree in reading order, panel by panel; within a panel the rows that show come first, then
// what is folded away. `open` holds nodes whose own fold does not count (the folder you are in, and above it).
export function treeOrder(nodes, panelIds, open = new Set()) {
  const kids = new Map(); // `${panelId}|${parentId}` -> nodes
  for (const n of Object.values(nodes)) {
    const key = `${n.panelId}|${n.parentId ?? ""}`;
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key).push(n);
  }
  for (const list of kids.values()) list.sort((a, b) => a.order - b.order);
  const out = [];
  for (const panelId of new Set([...panelIds, ...Object.values(nodes).map((n) => n.panelId)])) {
    const shown = [];
    const folded = [];
    const walk = (parentId, away) => {
      for (const n of kids.get(`${panelId}|${parentId ?? ""}`) ?? []) {
        (away ? folded : shown).push(n.id);
        walk(n.id, away || (!!n.collapsed && !open.has(n.id)));
      }
    };
    walk(null, false);
    out.push(...shown, ...folded);
  }
  return out;
}

export default {
  name: "tabstrip",
  deps: ["tree", "tabs", "panels", "windows", "settings"],

  setup({ api, bus, modules, log }) {
    const { tree, tabs, panels, windows, settings } = modules;
    settings.register("tabstrip", {
      followTree: {
        type: "boolean",
        label: "Keep Firefox's tab order the same as the sidebar, so Alt+1…9 and Ctrl+PageUp/PageDown count tabs as you read them",
        default: true,
      },
      countUnloaded: {
        type: "boolean",
        label: "Alt+number counts tabs that are not loaded. Untick and they stand aside (after the others), so the numbers go to loaded tabs",
        default: true,
      },
    });

    let timer = null;
    let waitingSince = 0;
    let running = null;
    let again = false;

    // The folder a window is looking into shows its rows even if it, or something above it, is folded.
    function openedIn(windowId, nodes) {
      const open = new Set();
      for (let id = windows.getView(windowId).folderId; id && nodes[id]; id = nodes[id].parentId) open.add(id);
      return open;
    }

    async function arrange() {
      if (!settings.get("tabstrip", "followTree")) return;
      const nodes = tree.all();
      const panelIds = panels.list().map((p) => p.id);
      const all = await api.tabs.query({});
      const strips = new Map(); // window id -> its tabs, in strip order
      for (const t of all.sort((a, b) => a.index - b.index)) {
        if (!strips.has(t.windowId)) strips.set(t.windowId, []);
        strips.get(t.windowId).push(t);
      }
      for (const [windowId, list] of strips) {
        const order = treeOrder(nodes, panelIds, openedIn(windowId, nodes));
        const place = new Map(order.map((id, i) => [id, i]));
        const pinned = list.filter((t) => t.pinned).length;
        const loose = list.filter((t) => !t.pinned);
        // A tab the tree does not know (yet) goes after the ones it does, in the order it had.
        const count = !!settings.get("tabstrip", "countUnloaded");
        const span = order.length + loose.length;
        const rank = new Map(loose.map((t, i) => [t.id, (place.get(tabs.nodeIdOf(t.id)) ?? order.length + i) + (!count && t.discarded ? span : 0)]));
        const now = loose.map((t) => t.id);
        const want = [...now].sort((a, b) => rank.get(a) - rank.get(b));
        const keep = steady(now, rank);
        for (const t of loose) if (inSet(t.splitViewId) || inSet(t.groupId)) keep.add(t.id);
        for (let i = 0; i < want.length; i++) {
          const id = want[i];
          if (keep.has(id)) continue;
          now.splice(now.indexOf(id), 1);
          const at = i ? now.indexOf(want[i - 1]) + 1 : 0;
          now.splice(at, 0, id);
          await api.tabs.move(id, { index: pinned + at }).catch((err) => log.warn("move failed", err)); // closed meanwhile, say
        }
      }
    }

    // One pass at a time; changes during a pass ask for another.
    function run() {
      if (running) { again = true; return running; }
      running = arrange()
        .catch((err) => log.warn("could not order the tabs", err))
        .finally(() => {
          running = null;
          if (again) { again = false; soon(); }
        });
      return running;
    }
    function soon() {
      if (timer === null) waitingSince = Date.now();
      else if (Date.now() - waitingSince >= MAX_WAIT_MS) return; // the pending one is due any moment
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; run(); }, QUIET_MS);
    }

    const events = ["tree:changed", "tab:created", "tab:removed", "tab:attached", "panel:changed", "panel:deleted", "window:viewChanged"];
    for (const name of events) bus.on(name, soon);
    const onSettings = ({ module }) => module === "tabstrip" && soon();
    bus.on("settings:changed", onSettings);
    soon();

    return {
      exports: { run },
      teardown() {
        clearTimeout(timer);
        for (const name of events) bus.off(name, soon);
        bus.off("settings:changed", onSettings);
      },
    };
  },
};
