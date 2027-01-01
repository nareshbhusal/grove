// shortcuts: Firefox keeps the keyboard shortcuts itself, so Grove's storage does not hold them. This puts the
// ones you changed into a full export (and so the automatic backups), and sets them again on import.
//
// It also lets the right Alt key work where the layout makes it AltGr (content/shield.js has the why): a press
// reported from a page is passed on as "shortcut:pressed", which the modules with shortcuts listen for beside
// Firefox's own commands.onCommand.
//
//   command  shortcuts:changed {}   the settings page changed one (so that the backup is rewritten)
//   message  shortcuts:list         from content/shield.js -> { keys: [{ name, keys }], either }
//   message  shortcuts:press        from content/shield.js: { name } was pressed with AltGr
//   message  shortcuts:are          to open pages when any of that changes
//   event    shortcut:pressed       { name, tab }

export default {
  name: "shortcuts",
  deps: ["io", "settings"],

  setup({ api, bus, hooks, commands, log, modules }) {
    const { settings } = modules;
    settings.register("shortcuts", {
      eitherAlt: {
        type: "boolean",
        label: "The right Alt key works for Grove’s shortcuts too, also where your keyboard layout makes it AltGr (on web pages and in Grove’s own pages; while typing, AltGr characters such as “ó” still type). Showing and hiding the sidebar stays with the left Alt: Firefox allows that only to its own shortcut",
        default: true,
      },
    });
    const either = () => settings.get("shortcuts", "eitherAlt") === true;
    const defaults = () => api.runtime.getManifest?.().commands ?? {};

    async function changed() {
      const out = {};
      const manifest = defaults();
      for (const c of (await api.commands?.getAll?.()) ?? []) {
        const usual = manifest[c.name]?.suggested_key?.default ?? "";
        if ((c.shortcut ?? "") !== usual) out[c.name] = c.shortcut ?? "";
      }
      return out;
    }

    hooks.tap("io:export", async (payload) => {
      const mine = await changed();
      if (Object.keys(mine).length) payload.shortcuts = mine;
      return payload;
    });

    hooks.tap("io:import", async (payload, { report }) => {
      const inc = payload?.shortcuts;
      if (!inc || typeof inc !== "object" || !api.commands?.update) return;
      const known = new Set((await api.commands.getAll()).map((c) => c.name));
      let set = 0;
      for (const [name, shortcut] of Object.entries(inc)) {
        if (!known.has(name) || typeof shortcut !== "string") continue;
        try {
          await api.commands.update({ name, shortcut });
          set++;
        } catch (err) {
          log.warn(`Firefox did not take the shortcut "${shortcut}"`, err);
        }
      }
      if (set) {
        report.shortcuts = set;
        onChanged();
      }
    });

    const bound = async () => ({
      keys: ((await api.commands?.getAll?.()) ?? []).filter((c) => c.shortcut).map((c) => ({ name: c.name, keys: c.shortcut })),
      either: either(),
    });

    // Like Firefox running the shortcut. Nothing is awaited on the way, so that the listeners run while the message
    // is being handled.
    function press(name, tab) {
      if (either() && typeof name === "string") bus.emit("shortcut:pressed", { name, tab });
    }

    const onMessage = (msg, sender) => {
      if (msg?.type === "shortcuts:list") return bound();
      if (msg?.type === "shortcuts:press") press(msg.name, sender?.tab);
      return undefined;
    };
    async function tellPages() {
      const told = { type: "shortcuts:are", ...(await bound()) };
      for (const t of await api.tabs.query({})) api.tabs.sendMessage?.(t.id, told)?.catch?.(() => {});
      api.runtime.sendMessage?.(told)?.catch?.(() => {}); // the sidebar and the drop-downs, which are not tabs
    }
    const onChanged = () => tellPages().catch((err) => log.warn("could not tell the pages about the shortcuts", err));
    api.runtime.onMessage.addListener(onMessage);
    api.commands?.onChanged?.addListener(onChanged); // changed in Firefox's own add-on settings
    bus.on("shortcuts:changed", onChanged);
    const offSettings = bus.on("settings:changed", (p) => (p?.module === "shortcuts" ? onChanged() : undefined));

    commands.register("shortcuts:changed", () => bus.emit("shortcuts:changed", {}));
    onChanged(); // for the pages that asked while Grove was still starting
    return {
      exports: {},
      teardown: () => {
        api.runtime.onMessage.removeListener(onMessage);
        api.commands?.onChanged?.removeListener(onChanged);
        bus.off("shortcuts:changed", onChanged);
        offSettings();
      },
    };
  },
};
