// Space acts when it is let go, not when it goes down, in the tree menu. Opening a tab on the way down hands the
// release to the page that has just come up, and a space bar coming up is "play/pause" on a video, or a click on
// the button that has the focus.
//
// Keys keep their order: if another key goes down before the space bar is up, the space is delivered first.
//
//   const space = onRelease((mods) => ...);   // the space, for real
//   keydown: if (space.down(e)) { e.preventDefault(); return; }
//   keyup:   if (space.up(e)) e.preventDefault();
//
// (content/menukeys.js does the same on web pages, where it cannot import this.)

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

export function onRelease(deliver) {
  let held = null;
  const flush = () => {
    const mods = held;
    held = null;
    if (mods) deliver(mods);
  };
  return {
    // -> true: this press is the space bar's and is being held back.
    down(e) {
      if (MODIFIERS.has(e.key)) return false;
      if (e.key !== " " || e.ctrlKey || e.altKey || e.metaKey) {
        flush();
        return false;
      }
      if (!e.repeat) {
        flush();
        held = { shift: e.shiftKey };
      }
      return true;
    },
    // -> true: that was the release of a held-back space.
    up(e) {
      if (e.code !== "Space" && e.key !== " ") return false;
      const was = held !== null;
      flush();
      return was;
    },
    drop() {
      held = null;
    },
  };
}
