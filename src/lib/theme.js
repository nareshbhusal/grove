// A Firefox theme's colours -> Grove's. Pure.
// Theme authors colour what they care about, so each thing is looked for in several places, and anything
// that would be hard to read is replaced.

// "#abc", "#aabbccdd", "rgb(…)", "rgba(…)", [r, g, b] -> [r, g, b, a] | null
export function parseColor(c) {
  if (Array.isArray(c)) return c.length >= 3 ? [c[0], c[1], c[2], c[3] ?? 1] : null;
  if (typeof c !== "string") return null;
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let x = m[1];
    if (x.length === 3 || x.length === 4) x = [...x].map((d) => d + d).join("");
    if (x.length !== 6 && x.length !== 8) return null;
    const v = (i) => parseInt(x.slice(i, i + 2), 16);
    return [v(0), v(2), v(4), x.length === 8 ? v(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const n = (v, max) => (v.endsWith("%") ? (parseFloat(v) / 100) * max : parseFloat(v));
    const out = [n(p[0] ?? "", 255), n(p[1] ?? "", 255), n(p[2] ?? "", 255), p[3] == null ? 1 : n(p[3], 1)];
    return out.every(Number.isFinite) ? out : null;
  }
  return null;
}

const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
const mix = (a, b, t) => [0, 1, 2].map((i) => a[i] * t + b[i] * (1 - t)).concat(1);
const hex = (c) => "#" + [0, 1, 2].map((i) => Math.round(Math.max(0, Math.min(255, c[i]))).toString(16).padStart(2, "0")).join("");

export function luminance(c) {
  const [r, g, b] = [0, 1, 2].map((i) => {
    const v = c[i] / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = [255, 255, 255, 1];
const INK = [28, 27, 25, 1];
const readable = (bg) => (contrast(WHITE, bg) > contrast(INK, bg) ? WHITE : INK);

// Which background and text go together, most fitting first.
const PAIRS = {
  sidebar: [["sidebar", "sidebar_text"], ["popup", "popup_text"], ["toolbar", "toolbar_text"], ["toolbar", "bookmark_text"], ["frame", "tab_background_text"], ["accentcolor", "textcolor"]],
  popup: [["popup", "popup_text"], ["sidebar", "sidebar_text"], ["toolbar", "toolbar_text"], ["toolbar", "bookmark_text"], ["frame", "tab_background_text"], ["accentcolor", "textcolor"]],
};
const ACCENTS = ["sidebar_highlight", "tab_line", "toolbar_field_border_focus", "popup_highlight", "tab_loading", "icons_attention"];

// -> { scheme, bg, bg2, hover, fg, fgDim, line, accent, accentSoft } or null (nothing to go by).
// `normalize` turns colour forms parseColor does not know (names, hsl) into ones it does.
export function paletteFrom(colors, { surface = "sidebar", normalize = (c) => c } = {}) {
  if (!colors) return null;
  const get = (k) => (colors[k] == null ? null : parseColor(colors[k]) ?? parseColor(normalize(colors[k])));
  const frame = get("frame") ?? get("accentcolor");
  const [bgKey, fgKey] = PAIRS[surface].find(([b]) => (get(b)?.[3] ?? 0) > 0) ?? [];
  if (!bgKey) return null;
  // A see-through toolbar shows the frame behind it.
  const bg = over(get(bgKey), frame && frame[3] > 0 ? over(frame, WHITE) : WHITE);
  const dark = luminance(bg) < 0.18;
  let fg = get(fgKey);
  fg = fg ? over(fg, bg) : null;
  if (!fg || contrast(fg, bg) < 4) fg = readable(bg);
  let accent = null;
  for (const k of ACCENTS) {
    const c = get(k);
    if (c && c[3] > 0 && contrast(over(c, bg), bg) >= 2.6) { accent = over(c, bg); break; }
  }
  accent ??= parseColor(dark ? "#7ba0ff" : "#2f5fd8");
  if (contrast(accent, bg) < 2.6) accent = fg;
  const line = get("sidebar_border") ?? get("toolbar_bottom_separator");
  let fgDim = mix(fg, bg, 0.66);
  if (contrast(fgDim, bg) < 3.2) fgDim = mix(fg, bg, 0.82);
  return {
    scheme: dark ? "dark" : "light",
    bg: hex(bg),
    bg2: hex(mix(fg, bg, 0.05)),
    hover: hex(mix(fg, bg, 0.1)),
    fg: hex(fg),
    fgDim: hex(fgDim),
    line: hex(line && line[3] > 0 ? over(line, bg) : mix(fg, bg, 0.15)),
    accent: hex(accent),
    accentSoft: `${hex(accent)}26`,
  };
}
