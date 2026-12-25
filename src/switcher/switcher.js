// The toolbar drop-down: the tree menu (menu-view.js) in a popup. State comes over the same bridge the
// sidebar uses, so a private window shows only its own.

import { connect } from "../sidebar/ui/client.js";
import { createTreeMenu } from "./menu-view.js";

const { id: windowId, incognito } = await browser.windows.getCurrent();
let state = null;
const menu = createTreeMenu({ root: document.getElementById("menu"), windowId, getState: () => state, onClose: () => window.close() });

document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  const typed = e.target instanceof HTMLInputElement;
  if (!menu.key(e.key, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey }, { typed, repeat: e.repeat })) return;
  e.preventDefault();
  e.stopPropagation();
});

menu.open();
connect((next) => {
  if (!!next.private !== !!incognito) return; // the first state is sent before the background knows who is asking
  state = next;
  menu.update();
}, { windowId, surface: "popup" });
