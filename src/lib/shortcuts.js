// Keyboard shortcuts as Firefox writes them ("Alt+Shift+Space"): from a key press, or from what someone typed.
// Firefox has the last word on what is allowed (commands.update refuses the rest).

const NAMED = {
  Comma: "Comma", Period: "Period", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Space: "Space",
  Insert: "Insert", Delete: "Delete", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
};

// The combination a keydown amounts to, or null: a modifier alone, a key shortcuts cannot use, no Ctrl or Alt.
export function comboFrom(e, { mac = false } = {}) {
  const code = e.code ?? "";
  let key = null;
  if (/^[a-z]$/i.test(e.key ?? "")) key = e.key.toUpperCase(); // the letter your layout gives
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9])$/.test(code)) key = code;
  else key = NAMED[code] ?? null;
  if (!key) return null;
  const mods = [];
  if (e.ctrlKey) mods.push(mac ? "MacCtrl" : "Ctrl");
  if (mac && e.metaKey) mods.push("Command");
  if (e.altKey || e.getModifierState?.("AltGraph")) mods.push("Alt"); // AltGr: see content/shield.js
  if (!mods.length && !/^F\d+$/.test(key)) return null;
  if (e.shiftKey) mods.push("Shift");
  return mods.length > 2 ? null : [...mods, key].join("+");
}

const WORDS = new Map(
  ["Alt", "Ctrl", "Shift", "Command", "MacCtrl", ...Object.values(NAMED)].map((w) => [w.toLowerCase(), w]),
);

// "alt + space" -> "Alt+Space"
export const tidyCombo = (text) =>
  String(text ?? "").split("+").map((p) => p.trim()).filter(Boolean)
    .map((p) => WORDS.get(p.toLowerCase()) ?? (/^([a-z]|f\d+)$/i.test(p) ? p.toUpperCase() : p))
    .join("+");
