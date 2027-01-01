// Settings → Shortcuts: the keys that work from anywhere in Firefox (manifest "commands"), and changing them.
// Self-contained: it talks to browser.commands, which keeps them. Firefox's own page for the same is
// about:addons → gear → Manage Extension Shortcuts.

import { h } from "../sidebar/ui/client.js";
import { comboFrom, tidyCombo } from "../lib/shortcuts.js";

const NAMES = {
  _execute_sidebar_action: "Show or hide the Grove sidebar",
};

export async function mountShortcuts(root, { commands = browser.commands, mac = /Mac/.test(navigator.platform), onChanged = () => {} } = {}) {
  const errors = new Map(); // command name -> what Firefox said
  let recording = null; // the button waiting for keys

  async function change(name, shortcut) {
    errors.delete(name);
    try {
      if (shortcut === null) await commands.reset(name);
      else await commands.update({ name, shortcut });
      onChanged();
    } catch (err) {
      errors.set(name, `Firefox did not take “${shortcut}”: ${err.message}`);
    }
    await draw();
  }

  async function draw() {
    const all = await commands.getAll();
    const label = (c) => NAMES[c.name] ?? c.description ?? c.name;
    const rows = all.map((c) => {
      const twin = c.shortcut && all.find((o) => o !== c && o.shortcut === c.shortcut);
      const input = h("input", { type: "text", class: "combo", spellcheck: "false", value: c.shortcut ?? "", placeholder: "none", "aria-label": `Shortcut: ${label(c)}` });
      // Enter or leaving the box applies it. Once: redrawing can make a browser report the same edit again.
      let applied = false;
      input.addEventListener("change", () => {
        if (applied) return;
        applied = true;
        change(c.name, tidyCombo(input.value));
      });
      // Listening happens on the button itself, which is not redrawn while it waits.
      const record = h("button", { class: "record", "data-records-keys": "" }, "Press keys");
      const rest = () => {
        if (recording !== record) return;
        recording = null;
        record.textContent = "Press keys";
      };
      record.addEventListener("click", () => {
        recording = record;
        record.textContent = "Press the keys… (Esc cancels)";
        record.focus();
      });
      record.addEventListener("blur", rest);
      record.addEventListener("keydown", (e) => {
        if (recording !== record || e.key === "Tab") return;
        e.preventDefault();
        if (e.key === "Escape") return rest();
        const combo = comboFrom(e, { mac });
        if (!combo) return;
        rest();
        change(c.name, combo);
      });
      return h("div", { class: "shortcut", dataset: { name: c.name } },
        h("span", { class: "what" }, label(c)),
        input, record,
        h("button", { class: "reset", title: "Back to Grove's default", onclick: () => change(c.name, null) }, "Reset"),
        errors.has(c.name) ? h("p", { class: "warn" }, errors.get(c.name)) : null,
        twin ? h("p", { class: "warn" }, `Also set for “${label(twin)}”: only one of the two will work.`) : null,
      );
    });
    root.replaceChildren(
      h("p", { class: "help" }, "Press “Press keys” and then the combination, or type its name (Alt+Space) and press Enter. It needs Ctrl or Alt (function keys may stand alone). Empty the box to have no shortcut. Whether the right Alt key counts too is under Settings → shortcuts."),
      ...rows,
      h("p", { class: "help" }, "A combination your desktop or Firefox already uses never reaches Grove. Alt+Space opens the window menu on Ubuntu and Windows. On Ubuntu you can free it with: ",
        h("code", {}, "gsettings set org.gnome.desktop.wm.keybindings activate-window-menu \"[]\"")),
    );
  }

  await draw();
  window.addEventListener("focus", () => { if (!recording) draw(); }); // changed in about:addons meanwhile
}
