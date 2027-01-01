// The toolbar drop-down: the tree menu (menu-view.js) in a popup. State comes over the same bridge the
// sidebar uses, so a private window shows only its own.

import { connect } from "../sidebar/ui/client.js";
import { followTheme } from "../sidebar/ui/theme.js";
import { createTreeMenu } from "./menu-view.js";
import { walkDirOf } from "../lib/walk.js";
import { onRelease } from "../lib/space.js";

const { id: windowId, incognito } = await browser.windows.getCurrent();
let state = null;
const theme = followTheme({ windowId, surface: "popup" });
const menu = createTreeMenu({ root: document.getElementById("menu"), windowId, getState: () => state, onClose: () => window.close() });

const space = onRelease((mods) => menu.key(" ", { ctrl: false, shift: mods.shift }));

document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  const typed = e.target instanceof HTMLInputElement;
  if (!typed && space.down(e)) return e.preventDefault();
  const dir = walkDirOf(e, state?.settings?.walk?.keys);
  if (dir) {
    e.preventDefault();
    menu.step(dir, "key");
    return;
  }
  if (!menu.key(e.key, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey }, { typed, repeat: e.repeat })) return;
  e.preventDefault();
  e.stopPropagation();
});
document.addEventListener("keyup", (e) => { if (space.up(e)) e.preventDefault(); });

menu.open();
connect((next) => {
  if (!!next.private !== !!incognito) return; // the first state is sent before the background knows who is asking
  state = next;
  theme(state.settings?.appearance?.followTheme !== false);
  menu.update();
}, { windowId, surface: "popup", onOther: (msg) => {
  if (msg?.type === "menu-step") menu.step(msg.dir, "command");
  else if (msg?.type === "menu-note") menu.say(msg.text);
} });
