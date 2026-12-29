// shortcuts: Firefox keeps the keyboard shortcuts itself, so Grove's storage does not hold them. This puts the
// ones you changed into a full export (and so the automatic backups), and sets them again on import.
//
//   command  shortcuts:changed {}   the settings page changed one (so that the backup is rewritten)
//   message  shortcuts:list         from content/shield.js: the keys now bound to Grove, to be kept from the page
//   message  shortcuts:are          to open pages when they change

export default {
  name: "shortcuts",
  deps: ["io"],

  setup({ api, bus, hooks, commands, log }) {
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

    const bound = async () => ((await api.commands?.getAll?.()) ?? []).map((c) => c.shortcut).filter(Boolean);
    const onMessage = (msg) => (msg?.type === "shortcuts:list" ? bound() : undefined);
    async function tellPages() {
      const list = await bound();
      for (const t of await api.tabs.query({})) api.tabs.sendMessage?.(t.id, { type: "shortcuts:are", list })?.catch?.(() => {});
    }
    const onChanged = () => tellPages().catch((err) => log.warn("could not tell the pages about the shortcuts", err));
    api.runtime.onMessage.addListener(onMessage);
    api.commands?.onChanged?.addListener(onChanged); // changed in Firefox's own add-on settings
    bus.on("shortcuts:changed", onChanged);

    commands.register("shortcuts:changed", () => bus.emit("shortcuts:changed", {}));
    return {
      exports: {},
      teardown: () => {
        api.runtime.onMessage.removeListener(onMessage);
        api.commands?.onChanged?.removeListener(onChanged);
        bus.off("shortcuts:changed", onChanged);
      },
    };
  },
};
