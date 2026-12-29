// The "Search engines" section of the options page. Self-contained: it talks to the engines module through
// its commands only, keeps its own state and redraws itself, so the rest of the page does not know about it.
// To drop the feature, delete this file, its <section> in options.html and its one call in options.js.

import { cmd, h, toast } from "../sidebar/ui/client.js";
import { stripAtSign } from "../lib/engines.js";

const MOZLZ4 = [0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0x00];

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function saveFile({ filename, mime, text }) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = h("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function mountEngines(root) {
  let engines = [];
  let dropEngine = "";
  let native = null; // Firefox's own list, once asked for
  let editing = null; // an engine id, "new", or null
  let draft = { name: "", keyword: "", url: "", icon: "" };
  let lastImport = null;
  let stripAt = true; // Firefox keeps keywords as "@wiki"

  const report = (p) => p.catch((e) => toast(e.message));

  async function load() {
    try {
      ({ engines, dropEngine } = await cmd("engines:list"));
    } catch (e) {
      root.textContent = e.message;
      return;
    }
    draw();
  }

  function icon(e) {
    if (e.icon) return h("img", { class: "eng-icon", src: e.icon, alt: "", width: 16, height: 16 });
    return h("span", { class: "eng-icon eng-tile" }, (e.name[0] ?? "?").toUpperCase());
  }

  function form(e) {
    const f = { ...e };
    const field = (key, label, attrs = {}) =>
      h("label", { class: "eng-field" }, h("span", {}, label),
        h("input", { type: "text", value: f[key] ?? "", spellcheck: false, autocomplete: "off", ...attrs, oninput: (ev) => { f[key] = ev.target.value; if (editing === "new") draft = { ...f }; } }));
    return h("div", { class: "eng-form" },
      field("name", "Name", { placeholder: "Wikipedia" }),
      field("keyword", "Keyword (optional)", { placeholder: "wk" }),
      field("url", "Address, with %s where the search goes", { placeholder: "https://en.wikipedia.org/w/index.php?search=%s" }),
      field("icon", "Icon address (optional)", { placeholder: "https://…/favicon.ico" }),
      h("div", { class: "row-actions" },
        h("button", { class: "primary", onclick: () => report(save(f)) }, editing === "new" ? "Add engine" : "Save"),
        h("button", { onclick: () => { editing = null; draw(); } }, "Cancel")));
  }

  async function save(f) {
    await cmd("engines:save", { id: editing === "new" ? undefined : editing, name: f.name, keyword: f.keyword, url: f.url, icon: f.icon });
    editing = null;
    draft = { name: "", keyword: "", url: "", icon: "" };
    await load();
  }

  async function chooseDrop(id) {
    await report(cmd("engines:setDrop", { id }));
    await load();
  }

  function row(e, i) {
    return h("div", { class: "eng-row" },
      icon(e),
      h("div", { class: "eng-main" },
        h("div", { class: "eng-name" }, e.name, e.keyword ? h("span", { class: "eng-kw" }, e.keyword) : ""),
        h("div", { class: "eng-url", title: e.url }, short(e.url, 80))),
      h("label", { class: "eng-drop", title: "Search with this engine when you drop text on the sidebar" },
        h("input", { type: "radio", name: "eng-drop", checked: dropEngine === e.id, onchange: () => chooseDrop(e.id) }), "dropped text"),
      h("div", { class: "eng-actions" },
        h("button", { title: "Move up", disabled: i === 0, onclick: async () => { await report(cmd("engines:move", { id: e.id, to: i - 1 })); load(); } }, "↑"),
        h("button", { title: "Move down", disabled: i === engines.length - 1, onclick: async () => { await report(cmd("engines:move", { id: e.id, to: i + 1 })); load(); } }, "↓"),
        h("button", { onclick: () => { editing = e.id; draw(); } }, "Edit"),
        h("button", { onclick: async () => { await report(cmd("engines:delete", { id: e.id })); load(); } }, "Delete")));
  }

  async function importFile(file, all, stripAt) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isMozlz4 = MOZLZ4.every((b, i) => bytes[i] === b);
    const args = isMozlz4 ? { mozlz4: toBase64(bytes) } : { text: new TextDecoder().decode(bytes) };
    const r = await cmd("engines:import", { ...args, all, stripAt });
    lastImport = r;
    toast(`${r.format} file: ${r.added} added${r.skipped.length ? `, ${r.skipped.length} skipped` : ""}.`);
    await load();
  }

  async function askFirefox() {
    native = await cmd("engines:firefox").catch(() => []);
    draw();
  }

  function draw() {
    const all = h("input", { type: "checkbox" });
    const strip = h("input", { type: "checkbox", checked: stripAt, onchange: (ev) => { stripAt = ev.target.checked; } });
    const file = h("input", { type: "file", style: { display: "none" } });
    file.addEventListener("change", async () => {
      const f = file.files[0];
      if (f) await report(importFile(f, all.checked, strip.checked));
      file.value = "";
    });

    const dropSelect = h("select", { onchange: (ev) => chooseDrop(ev.target.value) },
      h("option", { value: "", selected: !dropEngine }, "Firefox's default engine"),
      ...engines.map((e) => h("option", { value: e.id, selected: e.id === dropEngine }, e.name)));

    root.replaceChildren(
      h("p", { class: "hint" },
        "Your own search engines, kept by Grove. Firefox does not let an extension read the address of the engines you added, or change them, so this is a separate list: it is saved in Grove's backups and exports, and you can use it from the address bar (type ",
        h("code", {}, "gs"), " then a keyword and your search, e.g. ", h("code", {}, "gs wk red panda"), ") and for text you drop on the sidebar."),
      h("div", { class: "grid", style: { gridTemplateColumns: "1fr" } }, h("label", { class: "eng-pick" }, "Text dropped on the sidebar, and text typed in the search box without a keyword, is searched for with ", dropSelect)),
      engines.length ? h("div", { class: "eng-list" }, ...engines.map((e, i) => (editing === e.id ? form(e) : row(e, i)))) : h("p", { class: "hint" }, "No engines yet. Import them or add one below."),
      editing === "new" ? form(draft) : h("div", { class: "row-actions" }, h("button", { class: "primary", onclick: () => { editing = "new"; draw(); } }, "Add an engine")),

      h("h3", {}, "Import"),
      h("p", { class: "hint" },
        "From Firefox itself: open about:support, press “Open Folder” next to Profile Folder, and choose the file ", h("code", {}, "search.json.mozlz4"),
        " there (Firefox can stay open; Grove only reads a copy). From Grove (an engines export), or an OpenSearch .xml file, works too. Engines that are already here are left alone."),
      h("div", { class: "row-actions" },
        h("button", { onclick: () => file.click() }, "Choose a file…"),
        h("label", { class: "inline" }, all, " also the engines Firefox ships with"),
        h("label", { class: "inline" }, strip, " remove the @ in front of Firefox's keywords (“@wiki” becomes “wiki”)")),
      file,
      lastImport ? h("div", { class: "hint" },
        `Last import (${lastImport.format}): ${lastImport.found} found, ${lastImport.added} added.`,
        lastImport.unsupported?.length ? ` Not possible as a link (they search by POST): ${lastImport.unsupported.join(", ")}.` : "",
        lastImport.skipped.length ? h("ul", {}, ...lastImport.skipped.slice(0, 20).map((s) => h("li", {}, `${s.name}: ${s.why}`))) : "") : "",

      h("h3", {}, "Back up"),
      h("div", { class: "row-actions" },
        h("button", { disabled: !engines.length, onclick: async () => report(cmd("engines:export").then(saveFile)) }, "Download engines (JSON)")),
      h("p", { class: "hint" }, "Engines are also part of Export & import → Export JSON, and of the automatic backups (Settings → backup)."),

      h("h3", {}, "What Firefox lists"),
      h("p", { class: "hint" }, "Firefox only tells an extension each engine's name, keyword and icon, never its address. This shows which of them Grove does not have yet."),
      native
        ? h("div", { class: "eng-list" }, ...native.map((n) =>
            h("div", { class: "eng-row" },
              n.favIconUrl ? h("img", { class: "eng-icon", src: n.favIconUrl, alt: "", width: 16, height: 16 }) : h("span", { class: "eng-icon eng-tile" }, (n.name[0] ?? "?").toUpperCase()),
              h("div", { class: "eng-main" }, h("div", { class: "eng-name" }, n.name, n.alias ? h("span", { class: "eng-kw" }, n.alias) : "", n.isDefault ? h("span", { class: "eng-kw" }, "default") : "")),
              n.known ? h("span", { class: "hint" }, "in Grove")
                : h("button", { onclick: () => { editing = "new"; draft = { name: n.name, keyword: stripAt ? stripAtSign(n.alias) : n.alias, url: "", icon: n.favIconUrl.startsWith("data:") && n.favIconUrl.length > 65536 ? "" : n.favIconUrl }; draw(); root.scrollIntoView(); } }, "Add its address…"))))
        : h("div", { class: "row-actions" }, h("button", { onclick: () => report(askFirefox()) }, "Show Firefox's list")));
  }

  load();
  return { refresh: load };
}
