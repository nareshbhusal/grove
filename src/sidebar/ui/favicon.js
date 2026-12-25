// The icon of a tab: its own, or a stand-in. Shared by the sidebar and the tree switcher.

import { h } from "./client.js";
import { icon } from "./icons.js";

function siteOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.host.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// A letter tile for pages without a usable icon, coloured from the host so the
// same site always looks the same.
function tile(url) {
  const host = hostOf(url);
  const letter = host ? host[0].toUpperCase() : "";
  let hash = 0;
  for (const c of siteOf(url) || host) hash = (hash * 31 + c.charCodeAt(0)) >>> 0; // with the port: local apps differ
  const el = h("span", { class: `favicon tile${host ? "" : " blank"}` }, letter);
  if (host) el.style.background = `hsl(${hash % 360} 42% 42%)`;
  return el;
}

// Pages Firefox gives no usable icon for get a symbol for the kind of page they
// are, instead of a blank tile: local files, Firefox's own about: pages, add-on pages.
function systemIcon(url) {
  if (/^file:/i.test(url)) return "file";
  if (/^about:(blank|newtab|home)?$/i.test(url)) return "page";
  if (/^(about|chrome|resource|view-source|moz-src):/i.test(url)) return "internal";
  if (/^(moz-extension|moz-)/i.test(url)) return "puzzle";
  return null;
}

export function favicon(node) {
  const sys = !node.favIconUrl && systemIcon(node.url ?? "");
  if (sys) return icon(sys, { size: 14, cls: "favicon sys" });
  if (!node.favIconUrl) return tile(node.url);
  const img = h("img", { class: "favicon", src: node.favIconUrl, alt: "", referrerpolicy: "no-referrer", decoding: "async" });
  img.addEventListener("error", () => img.replaceWith(tile(node.url)), { once: true });
  return img;
}
