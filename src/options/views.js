// The settings page shows one section at a time: the nav links switch between them. The section is in the
// address (options.html#engines), so it can be linked to and survives a reload; the last one is remembered.
// Self-contained: it only needs the nav links and the <section> elements that are in the page.

const KEY = "grove:options:view";

export function mountViews({ nav = document.getElementById("nav"), root = document, onShow = () => {} } = {}) {
  const links = [...nav.querySelectorAll('a[href^="#"]')];
  const ids = links.map((a) => a.getAttribute("href").slice(1)).filter((id) => root.getElementById(id));
  if (!ids.length) return;

  const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const remember = (id) => { try { localStorage.setItem(KEY, id); } catch { /* private window, cleared site data */ } };

  function show(id, { push = false } = {}) {
    if (!ids.includes(id)) id = ids[0];
    for (const s of ids) root.getElementById(s).hidden = s !== id;
    for (const a of links) {
      if (a.getAttribute("href") === `#${id}`) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    remember(id);
    if (push && location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
    window.scrollTo(0, 0);
    onShow(id);
    return id;
  }

  nav.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    show(a.getAttribute("href").slice(1), { push: true });
  });
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));
  const first = show(location.hash.slice(1) || remembered() || ids[0]);
  return { show, current: () => first };
}
