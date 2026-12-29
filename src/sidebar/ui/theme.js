// Gives a Grove page the colours of the Firefox theme in use. The stylesheets read --theme-* with their own
// light/dark colours as the fallback, so clearing these puts everything back.
//
// Firefox only tells extensions about themes that are add-ons; with a built-in one it may say nothing, and then
// nothing changes.

import { paletteFrom } from "../../lib/theme.js";

const VARS = { bg: "--theme-bg", bg2: "--theme-bg-2", hover: "--theme-bg-hover", fg: "--theme-fg", fgDim: "--theme-fg-dim", line: "--theme-line", accent: "--theme-accent", accentSoft: "--theme-accent-soft", scheme: "--theme-scheme" };

// Returns set(enabled), to be called whenever the setting is known.
export function followTheme({ windowId, surface = "sidebar", api = browser, root = document.documentElement }) {
  let enabled = false;
  let turn = 0;
  const ctx = document.createElement("canvas").getContext("2d");
  const normalize = (c) => {
    if (typeof c !== "string" || !ctx) return c;
    ctx.fillStyle = "#000";
    ctx.fillStyle = c;
    return ctx.fillStyle;
  };

  async function apply() {
    const mine = ++turn;
    let palette = null;
    if (enabled && api.theme?.getCurrent) {
      try {
        const theme = await api.theme.getCurrent(windowId ?? undefined);
        palette = paletteFrom(theme?.colors, { surface, normalize });
      } catch { /* no theme to ask about */ }
    }
    if (mine !== turn) return;
    for (const [key, name] of Object.entries(VARS)) {
      if (palette) root.style.setProperty(name, palette[key]);
      else root.style.removeProperty(name);
    }
  }
  api.theme?.onUpdated?.addListener((info) => { if (info?.windowId == null || info.windowId === windowId) apply(); });

  return (next) => {
    if (next === enabled) return;
    enabled = next;
    apply();
  };
}
