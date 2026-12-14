// newtab: what address is the new-tab page right now.
//
// Firefox's own is about:newtab. An add-on that replaces it makes it the add-on's page (moz-extension://…), and Firefox
// says so, so Grove asks instead of guessing: a page of another add-on that opens in a tab you made yourself (an options
// page, a page you typed) is not a new-tab page, and treating it like one would swap the tab away or let a drop replace it.
//
//   newtab.isOverride(url)   true when `url` is the page another add-on put in place of the new-tab page
//   newtab.refresh()         asks Firefox again (the add-on can be turned on or off at any time) and gives the address
//   newtab.url()             the last address Firefox gave
//
// It needs the "browserSettings" permission (read only). Without it nothing counts as an add-on's new-tab page.

const pageKey = (url) => String(url ?? "").split(/[?#]/)[0];

export default {
  name: "newtab",
  deps: [],

  setup({ api, bus }) {
    let address = null;

    async function refresh() {
      try {
        const got = await api.browserSettings?.newTabPageOverride?.get({});
        address = typeof got?.value === "string" ? got.value : null;
      } catch {
        address = null;
      }
      return address;
    }
    const isOverride = (url) => !!address && /^moz-extension:\/\//i.test(address) && !!url && pageKey(url) === pageKey(address);

    refresh();
    // Every new tab asks again, so a change (an add-on installed, turned off) is known by the time it matters.
    bus.on("tab:created", () => { refresh(); });

    return { exports: { refresh, isOverride, url: () => address } };
  },
};
