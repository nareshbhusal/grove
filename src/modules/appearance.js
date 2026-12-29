// appearance: how Grove's own pages look. The colours themselves are applied by the pages (sidebar/ui/theme.js).

export default {
  name: "appearance",
  deps: ["settings"],

  setup({ modules }) {
    modules.settings.register("appearance", {
      followTheme: {
        type: "boolean",
        label: "Colour the sidebar and the tree menu like your Firefox theme (themes added from addons.mozilla.org; otherwise light or dark as before)",
        default: true,
      },
    });
    return { exports: {} };
  },
};
