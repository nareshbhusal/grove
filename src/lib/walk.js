// Stepping up and down the tabs as they stand in the sidebar (Alt+PageUp / Alt+PageDown). Pure.

// The tabs of a panel (or of the folder you are in) in reading order, pinned ones first.
// shown: false for what is folded away, kept in the list so that a step from a folded tab starts where it is.
export function walkOrder(nodes, panelId, folderId = null, pinned = []) {
  const kids = new Map();
  for (const n of Object.values(nodes)) {
    if (n.panelId !== panelId) continue;
    const key = n.parentId ?? "";
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key).push(n);
  }
  for (const list of kids.values()) list.sort((a, b) => a.order - b.order);
  const out = pinned.filter((id) => nodes[id]).map((id) => ({ id, shown: true }));
  const visit = (parent, away) => {
    for (const n of kids.get(parent) ?? []) {
      if (n.type === "tab" && !n.pinned) out.push({ id: n.id, shown: !away });
      visit(n.id, away || !!n.collapsed);
    }
  };
  visit(folderId ?? "", false);
  return out;
}

// The next tab from `fromId` going `dir` (1 down, -1 up), round the ends; null when there is no other.
export function nextTab(list, fromId, dir, eligible = () => true) {
  const len = list.length;
  if (!len) return null;
  let start = list.findIndex((x) => x.id === fromId);
  if (start < 0) start = dir > 0 ? -1 : len;
  for (let k = 1; k <= len; k++) {
    const x = list[(((start + dir * k) % len) + len) % len];
    if (x.id !== fromId && x.shown && eligible(x.id)) return x.id;
  }
  return null;
}

// The walk keys pressed inside a menu that has the keyboard: -1 up, 1 down, 0 not one. (Elsewhere they are Firefox
// shortcuts, which can be changed; these are the usual ones, by the walk.keys setting.)
export function walkDirOf(e, keys = "arrows") {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return 0;
  if (keys !== "jk" && (e.key === "ArrowUp" || e.key === "ArrowDown")) return e.key === "ArrowUp" ? -1 : 1;
  const letter = keys === "jk" || keys === "both" ? e.key?.toLowerCase() : "";
  return letter === "k" ? -1 : letter === "j" ? 1 : 0;
}
