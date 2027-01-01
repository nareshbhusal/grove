# Grove

Tree-style tabs, switchable panels, per-domain containers, folders and
export/import for Firefox. Small core, every feature is a module.

## Install

**To try it** (gone after Firefox restarts): `about:debugging#/runtime/this-firefox` →
**Load Temporary Add-on…** → pick `manifest.json`. Open the sidebar with `Alt+Shift+G`.

**To keep it** (survives restarts). Release Firefox only runs signed add-ons, so pick one:

1. *Any Firefox, recommended: sign it for yourself.* Free, not published anywhere.
   - Make an account at addons.mozilla.org, then create API credentials at
     `https://addons.mozilla.org/developers/addon/api/key/`.
   - In this folder run `npm install` once, then (needs Node):
     `WEB_EXT_API_KEY=<issuer> WEB_EXT_API_SECRET=<secret> npm run sign`
   - It writes a signed `.xpi` into `web-ext-artifacts/`. Open that file in Firefox
     (drag it onto a window, or `about:addons` → gear → *Install Add-on From File…*).
   - Every signing needs a higher `version` in `manifest.json` than the last one you signed.
     Install a newer signed file over the old one; your data stays.
2. *Developer Edition, Nightly or ESR, unsigned:* set `xpinstall.signing.required` to `false`
   in `about:config`, then build the package with just Python 3 (already on Ubuntu; no npm,
   no extra packages):
   `./scripts/make-xpi.py` (or `python3 scripts/make-xpi.py`). It writes
   `dist/grove-<version>.xpi`; install that from file (`about:addons` → gear → *Install
   Add-on From File…*). Release and Beta ignore that setting.
   Always install the `.xpi` that script makes, not a zip of the folder: Firefox calls the
   package "corrupt" unless `manifest.json` sits at the top of the archive. The script
   checks that, and that every file the manifest names is in the package.

Before switching between install kinds, export your data once (settings page → Export JSON).
The add-on id is `grove@local`; if addons.mozilla.org rejects it, change `id` in
`manifest.json`, but note that a new id is a new add-on with empty storage, so import your export.

Optional: hide Firefox's own tab strip so only Grove shows tabs. Extensions cannot
do this themselves (Firefox does not allow it), so it is a one-time profile change:
set `toolkit.legacyUserProfileCustomizations.stylesheets` to `true` in `about:config`, then
put this in `<profile folder>/chrome/userChrome.css` (the settings page walks through it):

```css
#TabsToolbar { visibility: collapse !important; }
```

Pinned tabs are not listed by Grove yet, so with the strip hidden they are out of sight.

### Local files

Firefox 153 and later keep extensions off `file://` pages until you allow it: `about:addons` → Grove → Permissions → **Access local files
on your computer**, then reload the file. Without it, Grove's page features (vim keys, link hints, find, the sidebar menu's page keys)
do nothing on local files. Web pages, the sidebar and the shortcuts need nothing. Grove cannot ask for this itself; Settings says when it
is off.

## What it does

| Feature | Where |
|---|---|
| Panels: separate contexts; switching hides other panels' tabs (`tabs.hide`) | `modules/panels.js` |
| Tree tabs: links become children, your own new tabs become siblings; drag and drop, collapse | `modules/tabs.js`, `modules/tree.js`, `lib/tree.js` |
| Folders as contexts: click a folder to work inside it (breadcrumb, tabs outside are hidden) | `modules/folders.js`, `modules/windows.js` |
| Notes: plain-text files that live inside folders | `modules/notes.js` |
| Containers by panel and domain; blocking reroute before any request | `modules/containers.js`, `lib/rules.js` |
| Select several rows (Ctrl/Cmd-click, Shift-click a range), drag them together, right-click for unload / load / close / move into a new folder / move to a panel | `sidebar/ui/tree-view.js`, `modules/menu.js` |
| Search (the magnifier, Ctrl+F or `/`): aimed at the panel you are in, or the open folder and its subfolders; matches titles and addresses; `AND`, "quotes" | `lib/search.js`, `sidebar/ui/search-bar.js` |
| Click outside an open right-click menu: it only closes it and never reaches what was underneath (a right-click still opens that thing's own menu) | `sidebar/ui/context-menu.js` |
| Drop a link, bookmark or downloaded file onto the list (or a panel tab) to open it as a tab right there | `sidebar/ui/external-drop.js`, `modules/tabs.js` |
| Rest on a panel tab while dragging to see that panel's tree and drop on an exact spot, without leaving your tab | `sidebar/ui/tree-view.js` |
| Folders show how many tabs and notes they hold, open or closed | `sidebar/ui/tree-view.js` |
| Exports named with date and time, saved into a folder inside Downloads; optional automatic backups | `modules/backup.js` |
| Notes open in a pane under the tab list (drag the divider), so tabs stay in view | `sidebar/ui/note-editor.js` |
| Unloaded tabs are shown dimmed; "Unload tab" / "Load tab" in the menu; tabs that were loaded are loaded again after a restart | `modules/tabs.js` |
| Closing the tab you are looking at goes to the one you used before it (and so on back), skipping tabs that are not loaded; "Unload tab" on the tab you are looking at does the same first | `modules/tabs.js`, `lib/succession.js` |
| Mute / unmute from the speaker icon; playing-sound hints on panels and collapsed branches | `modules/tabs.js`, `sidebar/ui/tree-view.js` |
| Export JSON / Markdown / bookmarks HTML; import JSON (merge or replace); notes included | `modules/io.js` |
| Settings page generated from module-declared schemas, plus a diagnostics log you can switch off | `modules/settings.js`, `modules/diagnostics.js`, `options/` |

Shortcuts: `Alt+Shift+Period` / `Alt+Shift+Comma` next/previous panel, `Alt+O` [search the web](#search-the-web-without-opening-a-tab-first). All shortcuts can be changed in Settings → Shortcuts.
Everything is also reachable from the background console: `__grove.ctx.commands.list()`.

### Alt+number counts the rows you see

`Alt+1`…`Alt+8` (`Alt+9`: the last tab) and `Ctrl+PageUp`/`PageDown` are Firefox's own keys and count the tabs in Firefox's
own strip. Grove keeps that strip in the order of the sidebar, as if the tree had no branches:

```
x            Alt+1
y            Alt+2
├ ya         Alt+3
└ yb         Alt+4
z            Alt+5
```

- Folders and notes are not tabs and take no number.
- Tabs folded away come after the rows that show, so they use up no numbers (`Alt+9` can therefore land on one of them).
- Tabs that are not loaded are counted, unless you untick "Alt+number counts tabs that are not loaded": then they stand
  aside the same way, after everything else, and the numbers go to loaded tabs. Loading one gives it its place back.
- Other panels, and everything outside a folder you are in, are hidden and not counted.
- Pinned tabs come first: Firefox insists, and Grove does not list them.
- A tab in a split view or in one of Firefox's own tab groups is left where it is.
- The tree decides. A tab you drag about in Firefox's own strip is put back at the next change.

To leave Firefox's order alone, turn off "Keep Firefox's tab order the same as the sidebar" in the settings (`modules/tabstrip.js`).

### The tree menu: look around without switching

`Alt+Shift+Space` puts the keyboard on the tree, on the tab you are on. Nothing switches until you choose. Settings → switcher says
what opens:

- **a drop-down from the toolbar** (the default; the Grove toolbar button always opens this one);
- **selector mode: a keyboard cursor on the sidebar as it is**, with the panel's bookmarks above the tabs (or the bookmark view, if that
  is open);
- **a compact tree over the sidebar**, with the drop-down's keys.

The same shortcut again closes it. Change the shortcut in Settings → Shortcuts: press the new combination, or type its name. `Alt+Space`
is allowed, but Ubuntu and Windows use it for the window menu, so it never reaches Firefox until you free it there (Ubuntu:
`gsettings set org.gnome.desktop.wm.keybindings activate-window-menu "[]"`).

In the sidebar the menu needs keys, and Firefox does not reliably move the keyboard into a sidebar from a shortcut
([bug 1502713](https://bugzilla.mozilla.org/show_bug.cgi?id=1502713)). So while the menu is up, the web page you are on passes its keys
to it and sees none of them (`content/menukeys.js`); clicking the page, switching tabs or a minute without a key ends that. On pages
extensions cannot run on (`about:…` such as Firefox's settings and add-on pages, other add-ons' pages, addons.mozilla.org) nothing can
pass keys on and nothing else moves the keyboard into the sidebar, so **the drop-down opens there instead**, and says why. (If the sidebar
already has the keyboard, it is used.) A few pages, such as the PDF viewer, cannot pass keys on either: the menu says so, and a click on
it lets you use it. A few combinations are Firefox's own and no add-on can take them from a page, `Ctrl+N` (new window) among them.

#### Selector mode

| Keys | Does |
| --- | --- |
| `j` `k`, arrows, `Ctrl+J` `Ctrl+K` | move |
| `gg` `G`, `Home` `End`; `d` `u`, `Ctrl+D` `Ctrl+U`, `PageDown` `PageUp` | ends; ten rows |
| `{` `}` | the previous, next branch or folder |
| `l` `h`, right, left; `Tab`, `Shift+Tab` | unfold, fold; `Shift+Tab` every level |
| `za` `zo` `zc`, `zA` `zO` `zC`; `zM` `zR`; `zz` | fold as in vim (capitals: every level); fold all, unfold all; centre |
| `L`, `H` | look into the folder under the cursor; look back out |
| `gt`, `gs` or `gT`; `]` `[` | look at the next, previous panel |
| `Enter`, `Space`, `o` | open the tab or bookmark, or go into the folder |
| `Shift+↑` `Shift+↓`, `J` `K` | select |
| `V`; `v` | select by moving, as vim's visual mode; add or remove this one row |
| `a`, the Menu key, `Shift+F10` | the right-click menu, for the row or the selection |
| `x`, `Delete` | close the tab, or the selected tabs (never a bookmark, folder or note) |
| `/`, then `n` `N`; `Ctrl+S` `Ctrl+R` | go to text in a title or address, then the next, previous match |
| `f` | filter the list (the sidebar's search) |
| `s` | [search the web](#search-the-web-without-opening-a-tab-first), in a new tab |
| `1`…`9` | open what `Alt+` that number would (the numbers are not shown here) |
| `?` | show or hide the key hints under the list |
| `Esc` | one step back: the search, the selection, the looking around, then out |
| `q` | out |

`Space` opens when you let go of it, so that the release does not reach the tab that comes up (on a video it would be play/pause).

`/` behaves as in vim: it moves as you type, lights the matches, `Enter` keeps them, `Esc` (or `Ctrl+G`) puts you back where you were.
While typing, `↑` `↓` (or `Ctrl+P` `Ctrl+N`) go through your earlier searches, as in vim: only those that start with what you have
typed. `Enter` on an empty line repeats the last one. They are kept across restarts, except from private windows. Folded branches are
searched and opened to show a match; bookmarks inside a folded bookmark folder are not searched. `m` and `'` are left free for marks.

**In the right-click menu**, `j` `k` move, `g` `G` go to the ends, `Enter` `Space` `l` `o` choose, and `q` `h` `a` `Esc` close it.
**`/` narrows it**, as with `M-x` in Emacs: the first item left is highlighted and `Enter` chooses it. Words can be typed in any order,
and items where they begin a word win (`ren` is *Rename*, not *children*). While narrowing, move with the arrows or `Ctrl+J` `Ctrl+K`;
`Esc`, `Ctrl+G` or `Backspace` on an empty line brings all the items back. Dialogs the menu opens (rename, new folder, save to) take what you type, `Enter` and `Esc`.

(`sidebar/ui/sidebar-cursor.js`, with `cursor-find.js`, `cursor-popups.js` and `cursor-websearch.js`; the keys in `lib/cursor.js`.)

#### The drop-down and the compact tree

| Keys | Does |
| --- | --- |
| `j` `k`, arrows; `gg` `G`; `d` `u`; `{` `}` | move; ends; ten rows; branches |
| `l` `h`, `Tab`, `Shift+Tab` | unfold, fold (in the menu only: the sidebar stays as it was) |
| `Enter`, `Space`, `o`, click | open the tab, or go into the folder |
| `/` | filter every panel by title and address; `Esc`, or `Backspace` on an empty box, goes back |
| `gt`, `gs` or `gT`; `]` `[`; `Backspace` | next, previous panel; out of a folder |
| `x`; `1`…`9`; `?` | close the tab; what `Alt+` that number would; hide or show the hints |
| `Esc`, `q` | close the menu |

Pinned tabs are listed at the top. There is no vim key to open the tree menu: Firefox lets only a click or an extension shortcut open a
drop-down or the sidebar, not a key pressed on a web page. (`src/switcher/`: `menu-view.js`; keys and rows in `lib/switcher.js`.)

### Alt+Up / Alt+Down: walk the tabs

Up and down the tabs as the sidebar lists them (pinned ones first), round the ends. Folders, folded branches and, by default,
tabs that are not loaded are passed over. Under Settings → walk:

- **Which keys:** `Alt+↑` `Alt+↓`, `Alt+K` `Alt+J` (as in vim), or both (default).
- **What they do:** go to that tab (default), or only highlight it. Highlighting opens the tree menu (drop-down or sidebar, whichever
  you chose for it); `Enter` opens the tab, `Esc` leaves you where you were.
- **Pass over tabs that are not loaded** (default on).
- Or turn the keys off. The keys themselves are changeable in Settings → Shortcuts.

While the tree menu is up they move in it.

A web page is not shown the keys that are bound to Grove (`content/shield.js`, for all of Grove's shortcuts). Without that, a page
that handles the arrow keys and does not look at `Alt` cancels `Alt+↑` `Alt+↓`, and Firefox never runs them.

**If they seem to do nothing**, press them once and look under Settings → Diagnostics. A line there says what Grove did (for instance,
that every other tab in sight is not loaded). No line means Firefox never passed the key on: another add-on, your desktop or the page
is using the combination, so give it another one under Settings → Shortcuts. (`modules/walk.js`, `lib/walk.js`.)

### The right Alt key

Many keyboard layouts make the right Alt key **AltGr**, which types extra characters and which Firefox does not count as Alt, so no
extension shortcut fires for it. With Settings → shortcuts → right Alt on (the default), Grove takes its own shortcuts from AltGr too.
What that can and cannot do:

- It works on web pages and in Grove's own pages (sidebar, drop-downs, settings). Not where add-ons cannot listen: `about:` pages,
  addons.mozilla.org, the address bar, other add-ons' pages.
- While you type, an AltGr press that gives a character of its own (`ó`) types it. Elsewhere the shortcut wins.
- Showing and hiding the sidebar stays with the left Alt, and with the sidebar closed the tree menu drops down from the toolbar
  instead: Firefox lets only its own shortcuts open a sidebar.
- The drop-downs need Firefox 149 or newer.

To make the right Alt an ordinary Alt everywhere instead (you lose AltGr characters):

- i3 and other window managers: `setxkbmap -option lv3:ralt_alt`, and to keep it, in `~/.config/i3/config`:
  `exec_always --no-startup-id setxkbmap -option lv3:ralt_alt`
- GNOME: `gsettings set org.gnome.desktop.input-sources xkb-options "['lv3:ralt_alt']"` (replaces other keyboard options you have set)

What the right Alt is now: `xkbcomp $DISPLAY - | grep -A2 'key <RALT>'` (`Alt_R` is Alt; `ISO_Level3_Shift` is AltGr; `Multi_key` is
Compose, which Grove cannot use). (`content/shield.js`, `modules/shortcuts.js`.)

### Search the web without opening a tab first

- **`Alt+O`**, from anywhere (web pages, settings and add-on pages alike): a search box drops down from the Grove button.
- **`s` in selector mode**: the same, typed into a line under the list.

**Text selected on the page is filled in** for you, selected: `Enter` searches for it, typing replaces it, `→` keeps it and goes on
after it. (Not from password fields, and not on the pages Firefox keeps add-ons out of: `about:` pages, addons.mozilla.org, the PDF viewer.)

Type what to look for and press `Enter`. The results open in a new tab, the next sibling of the tab you are on (an empty tab you are on
is used instead). `Ctrl+Enter` searches in the tab you are on. An address opens as an address.

With [your search engines](#search-engines), start with a keyword (`wk red panda`), or write it as in the address bar (`gs wk red panda`).
`Tab` completes a keyword from its first letters, or from the engine's name. An `@` in a keyword can be left out after `gs` and when
completing (`yout` `Tab` gives `@youtube`); without `gs` it has to be there, so that an ordinary search stays one. Without a keyword, the
engine chosen for dropped text is used, else Firefox's. **`gs wk` also works at the end of the line** (`red panda gs wk`), with the
same completing; only if an engine has that keyword, and a `gs keyword` at the start wins (Settings → quicksearch to turn it off).
`↑` goes back through your earlier searches, as `/` does; `Esc` closes.

**Suggestions.** As you type, the drop-down lists matching bookmarks (★) and, if you turn it on, pages from your history. Every word
has to be in the title or the address. `↓` `↑` (or `Ctrl+J` `Ctrl+K`) pick one, `Enter` opens it in a new tab, `Ctrl+Enter` in this
one, and a click works too. Nothing is picked until you move to it, so `Enter` alone always searches for what you typed. With nothing
picked, `↑` still goes to your earlier searches. No suggestions once an engine is named (`wk …`, `gs …`). Selector mode's `s` line has
none.

Under Settings → quicksearch: suggestions from bookmarks (on), from history (off; turning it on makes Firefox ask for the permission),
the list of keywords, the line of key hints and `gs keyword` at the end of the line.

Change the shortcut in Settings → Shortcuts. (`modules/quicksearch.js`, `src/search/`, `lib/websearch.js`, `lib/suggest.js`, `lib/history.js`.)

### Theme colours

The sidebar and the tree menu take their colours from your Firefox theme (Settings → appearance). Hard-to-read combinations are
adjusted. Firefox only tells extensions about themes that are add-ons (from addons.mozilla.org, or made with Firefox Color): with
a built-in or system theme it may report nothing, and Grove stays light or dark as before. (`lib/theme.js`, `sidebar/ui/theme.js`.)

### Where new tabs go

Tree position means "where did this come from":

- a link opened from a tab: **child** of that tab. Where among its children is a setting (Settings → tabs → "A tab opened from a link goes…"): after the ones already there
  (the default: oldest first), above them (newest first, right under the opener), or **together**: above the older children, but links opened within a few seconds of each other keep
  the order you opened them in, as a block
- a tab you open yourself (Ctrl+T, the + button): **sibling** of the current tab, after the current tab's whole subtree (setting: child, top of the folder or panel, or end of list)
- the new tab that opens when the last loaded tab closes: always at the very **top** of the folder or panel you are in (never under the unloaded tab Firefox woke)
- inside an open folder, new tabs land in that folder

Whether a tab came from a link is decided from two independent signals
(`tab.openerTabId` and `webNavigation.onCreatedNavigationTarget`, which may
arrive late and then moves the tab under its opener). If neither fires, the tab
is treated as opened by you, so it lands right beside where you were. Every
decision is listed under **Diagnostics** on the settings page.

### Folders, notes and the containment rules

```
folder  holds folders, tabs and notes (and may sit at the top of a panel)
tab     holds only tabs (children = "opened from this")
note    holds nothing, and only exists inside a folder
```

Clicking a folder opens it as a context, like switching panel: the sidebar shows
its contents, tabs outside it are hidden, one of its tabs becomes active. The
chevron still expands a folder in place in the whole-panel view. Leaving a panel
and coming back returns you to the folder you had open; clicking the active
panel goes to its top level. Activating a tab outside the open folder (from the
browser) widens the view so you never look at a tab that is not in the list.

Notes are stored under their own storage keys, not in the tree, so long texts do
not slow down sidebar updates. Ungrouping a folder is refused when that would
leave notes outside any folder.

### Selecting folded rows

Ctrl/Shift-selecting a folded tab or folder selects everything folded inside it as well; deselecting it clears them.
Menus, drags and closing act on the whole selection.

### Moving a tab out one level

A link opened from a page becomes a child of the tab it came from. When it should have been a sibling, take it out
with **Alt+Shift+Left** (works from the page, no need to click the sidebar) or right-click → "Move out one level" (also for
several selected rows). The tab lands right after its former parent, and its own children come with it. Only a child of
a tab moves; tabs inside a folder stay in their folder. The shortcut can be turned off under Settings → tabs, or
changed in about:addons → ⚙ → Manage Extension Shortcuts.

### Copying a link

*Copy link* is on a tab's right-click menu; with several tabs selected it becomes *Copy N links* (one per line). (The bookmarks view has *Copy address* the same way.)

### Hovering a tab

Settings → hover.

- **Tooltip**: the address (as before), the title, or both.
- **Page preview**: off (default), on when hovering the tab, or on when hovering its icon only. A card with a picture of
  the page and the same title/address text appears over the list after a short wait (setting; moving from one tab to
  the next shows at once). Its width is a setting; it never exceeds the sidebar. Clicking, scrolling, dragging or pressing a key dismisses it.
- The picture is a screenshot (`tabs.captureTab`) taken while the tab is in front, about a second after it loads and when you
  arrive on it. Firefox can only draw the tab you are looking at, so a tab you have not visited since turning this on shows
  "No preview yet". Pictures are kept in memory (the latest 150): not saved, not exported, gone on restart, and a private
  window's pictures go only to private windows. Switching the preview off discards them and stops capturing.
- Folders, notes and Firefox's own pages (about:…) have no preview; they keep the browser's tooltip.

### Vim-style keys

Settings → vim (off until you tick it; untick to pause). They work on web pages and while the sidebar has the focus,
and are ignored while you type in a field or hold Ctrl, Alt or Meta.

| Keys | Does |
| --- | --- |
| `gt` | next tab |
| `gT`, `gs` | previous tab |
| `t` | new tab in the current panel (goes into the panel's container, like the + button) |
| `x` | close the tab. Never the window: closing the last tab opens a new one in its place (and on an already empty last tab it does nothing). Ctrl+Q closes the window |
| `r` | reload the tab (like Ctrl+R) |
| `/` | search, wherever focus is: **on a page**, find in the page (a bar at the bottom; see below); **in the sidebar**, Grove's own tab search (the field opens, or the bookmark search while bookmarks are showing) |
| `f` | label what can be clicked (see below) |
| `j`, `k` | scroll down, up a little (a single press glides; holding repeats instantly so it keeps up) |
| `d`, `u` | scroll half a screen down, up (smooth) |
| `gg`, `G` | top, bottom of the page |
| `H`, `L` | back, forward (the arrows next to the address bar) |
| `<<`, `>>` | move the tab up, down among its siblings (Shift+, and Shift+. pressed twice); never across levels, children travel with it |

`j k d u gg G` are the scroll keys. They move what the browser's own keys would: the box the focus is in (if it can go that way), else **the page**, whenever the page scrolls by a real
amount. A widget on the page, a ticker, a consent box, a list under the middle of the window never takes them (a page at its end stays at its end; that was a bug: such a box
took every key that goes *down* while the page itself still took the ones that go up). Only when the page does not scroll (an app that fixes the page and scrolls a panel, often a custom element or a box inside a shadow tree)
the **biggest** box in view that can go that way is used. In the sidebar they scroll the list. Holding `j`/`k`/`d`/`u` keeps scrolling the same box. A separate setting turns
them off, for pages or extensions that own those keys. `test/browser/` has page shapes to check this against in a real browser (Playwright, not part of `npm test`).

**Link hints (`f`).** Every link, button, field and other clickable thing in view gets a short label, a dark chip with a mint edge (fields are violet), so it is not the usual yellow
and reads on light and dark pages alike, sitting on its top-left corner. Type the label to click it: links open, buttons press, a text field gets the cursor (the letters you
typed are not written into it). The labels are as short as they can be and none begins another, so a label is done on its last letter.
While you type, labels that no longer match disappear; Backspace takes a letter back, Esc leaves, and a letter that matches nothing is ignored.
**Shift with the last letter of a link's label opens it in a new tab as a child of the current one**, in the same container and behind it, so you can
keep reading (Settings → vim can bring it to the front). Shift on a button or field just clicks it. Labels follow their elements as the page scrolls.
The labels (and the `/` find bar) sit in a plain `div` with a closed shadow root and every property that keeps it visible set inline with `!important`
(`src/content/overlay.js`), so a page stylesheet that hides undefined custom elements, or restyles `div`s, cannot hide them: before, such a page showed nothing
while the keys still worked and clicked things unseen.
Things hidden behind a dialog, disabled, invisible, or off the screen get no label; frames of the same site are included, and so is everything a
component draws inside its own shadow tree (a gallery's next and previous arrows, say: the browser's hit test stops at the component, so each tree
is asked in turn). Something is "hidden behind" only if none of five spots on it is what you would hit, so an icon laid over the middle of a
button does not hide it. A control that is transparent until hovered (arrows that fade in) is still labelled: if you can click it, it is there.
A wrapper a page made clickable (a hand cursor, `onclick`) gives way to the links and buttons inside it, which are what you mean; but a card that is
clickable as a whole **keeps a label of its own, placed on a part of it that is not covered by those**, such as its text, so the body of a post can be opened too.
A page can make something clickable with a listener, which no extension can see; those are only found if the page also shows a hand over them or marks them up. The letters, and whether `f` is on at all, are in Settings → vim.
Not offered: `F` and multi-link modes: Shift on the last letter is the one gesture for "in a new tab".

Next/previous follow the order of the sidebar, wrap around, step over what is folded away, and stay in the open
panel (or folder). They skip tabs that are not loaded unless the setting says they count (then they load when you arrive), and the settings list
sites where the keys stay out of the way (same patterns as container rules: `github.com`, `*.example.com`,
`example.com/docs`, `=example.com`, `/regex/`; `#` starts a comment). The exceptions apply to pages, not to the sidebar.

**Vim keys…** on a tab's right-click menu (when vim is on and the site is not already excluded): the keys off for this tab, for this site until the
browser closes, or for every tab (pause / resume); the scroll keys (`j k d u gg G`, which sites like to bind too) off on their own for a tab or site; and *Never use vim keys on
this site*, which adds the site to the exceptions list in Settings. The first group is kept in memory only (`modules/session.js`): a restart clears it, a tab's own switches go when it closes, and it never reaches
the settings page, a backup or an export. A module offers its own with `session.register(key, { group, noun, scopes, when, extras })` and reads it with `session.isOff(key, { tabId, url })`.

One press does one thing: the keypress and key-up of a key Grove took are kept from the page too, and the background drops
a repeat of the same key sequence (or a bare `t` right after `gt`) that arrives within 100 ms. Every key, from a page or the sidebar, is
recorded under Diagnostics (kind "vim", with which frame it came from and whether it was done or ignored).

Using it beside Vimium (or another key extension): both listen to the same keys, and whichever runs first on a page takes them. Turning
the other one off for these keys is the reliable fix; Vimium's "Excluded URLs and keys" can pass chosen keys through to the page
(pattern `^https?://`, keys `gt gT gs t x r f / H L j k d u gg G << >>`; from memory, check Vimium's own help).

**Find on the page (`/`).** On a web page `/` opens a small bar at the bottom; matches light up as you type (mint, the current one violet; the bar shows
"3 / 17"). It ignores case unless you type a capital letter, treats any run of whitespace as one space, and finds text across tags
(`foo <b>bar</b>`). Only text you can see counts, and text inside input fields is not searched. **Enter** keeps the matches and gives the page back; then
**`n` / `N`** step to the next / previous match (wrapping round) until **Esc** clears them. While the bar is open **Up/Down** step through the matches, and
Esc or Backspace on an empty box close it. The page never sees what you type in the bar, and `n` / `N` are left to the page whenever nothing is being searched.
It searches the frame you are in. In the sidebar `/` is Grove's own search instead, so the same key searches whichever of the two has the focus.
(Highlighting uses Firefox 140's CSS Custom Highlight API; if a page blocks it, the current match is selected instead.)

Limits: Firefox does not run extension scripts on its own pages (about:…), on addons.mozilla.org, in the PDF viewer or in
view-source, so the keys do nothing there unless the sidebar is focused. A `g` or `<` that begins a sequence is not passed
to the page; use the exceptions for sites with their own shortcuts.

### Bookmarks

The bookmark button in the toolbar (or Ctrl+B in the sidebar) swaps the tab list for **Firefox's own bookmarks**: a viewer and manager,
with no second copy. Everything you do there is done to the real bookmarks, and what changes elsewhere (the Library, Firefox Sync) shows up
as it happens. Choose a place with the chips (Toolbar, Other; Mobile when it has something; Menu last, and only when it holds something: it is Firefox's built-in
folder, which no extension can delete); searching looks in all of them, by the words in a title or address or in the names of the folders around it: searching a folder's name shows what is inside it ("cooking" lists the Cooking folder and everything in it, "cooking pasta" only the pasta things in it).

- **Save**: right-click a tab, a tab with children (*Bookmark tab* for just that page, or *Bookmark tab and children*), a folder or a selection → *Bookmark…*. A picker shows your real bookmark folders and you **choose where it goes**
  (it opens on the folder you used last; *New folder…* makes one inside the chosen one). Tick *Always save here, and stop asking* to make that folder the default:
  from then on the menu offers *Bookmark tab to “Inbox”* (straight there) and *Bookmark tab to…* (the picker). Settings → bookmarks turns asking back on.
  Grove makes no folder of its own; with no choice and no default it is Other Bookmarks. A tab with children, or a folder, becomes a bookmark *folder* of the same shape, so
  the hierarchy survives; several things at once keep together in a folder named for the moment ("Saved 2026-10-16 14:30"). Saving again changes
  nothing: pages already there are skipped. New tabs and notes are left out (notes live only in Grove folders).
- **Open**: click opens it, or switches to the tab that already shows it (a dot marks pages open now; a setting turns the switching off).
  Middle-click (or Ctrl+Enter) opens it behind, Shift+Enter as a child of the current tab. **A folder opens as a Grove folder of saved tabs that are not
  loaded**: they cost nothing until you click one ("Open and load all" if you want them live). In a private window it opens in the private space only.
- **Select several**, as with tabs: Ctrl/Cmd-click toggles a row, Shift-click selects a range (Shift+Up/Down, Space and Ctrl+A do the same from the keyboard);
  a plain click or Esc clears it. Drag any selected row to move them all together; right-click for *open them all* (behind, or as children of this tab),
  *move to…* (the folder picker), *copy addresses* and *delete* (one Undo brings all of them back). A selected folder stands for what is inside it. Opening behind /
  as a child moved to middle-click, the menu, and Ctrl+Enter / Shift+Enter, since Ctrl- and Shift-click now select.
- **Manage**: right-click for rename, change address, copy address, new folder inside, delete. Drag to reorder or move into a folder; drop a link from a page to
  add it where you drop. Delete, and an *Undo* bar brings back the last thing deleted, folder contents and place included. Arrow keys, Enter, F2, Delete, `/` and Esc work.
- **Backups**: a JSON export (and so the automatic backups) carries the bookmarks too: all of them, or none (Settings → bookmarks).
  Importing adds the ones you are missing and never removes or replaces any, so importing twice changes nothing. A panel-only export has no bookmarks.

**A panel's own bookmarks.** A panel can be linked to one real bookmark folder and show it in a section **above its tabs** (right-click the panel → *Show bookmarks*,
which makes *Other Bookmarks › Grove › <panel name>* the first time, or *Bookmarks folder…* to use any folder you already have; Settings → Panels has the same).
It is an ordinary Firefox folder: Sync, the Library and the address bar see it, and the manager above edits it. The section has a header that folds it away (and remembers
that), a count, and a button for a new subfolder (so does a right-click on the header or on empty space in the list: *New folder…*); it is a separate box, not part of the tab tree, so it never takes part in tab placement, hiding or the vim keys.
A click opens the page **in this panel**, or switches to a tab of **this panel** that already shows it (a page open in another panel does not count). Drag a tab, or a branch, onto the section
(or onto its header, also while it is folded) to bookmark it there (the tab stays where it is: it is a copy); drag a link from a page to add it; select several, rename, move and delete work as in the manager. If the folder is
deleted in Firefox, the panel forgets it. Private panels have none. An export carries the folder as its place (*Other › Grove › Work*), not an id, and an import links the panels it creates
to it again (making the folder if the file's bookmarks did not hold it).

**After a close, or an unload.** Firefox decides which tab to show when the one you are looking at closes, and it can pick a tab that is not loaded (showing it loads it).
Firefox lets an extension name that tab (`tabs.update`, `successorTabId`), so Grove keeps one named on the tab you are looking at: the one you showed just before it, else
the one before that, and so on. A tab you opened behind the current one (a double-click, a middle-click) and have not shown yet counts as the one you used last, from the moment it opened (even though a link's tab is announced blank and gets its page a moment later); several of them are used newest first, before the tabs you had viewed earlier. **Tabs that are loaded come first, and only they are
ever gone back to**: loaded tabs with a page (the most recent first; loaded ones the session has not shown yet follow, by Firefox's own `lastAccessed`), then loaded **empty** tabs
(a blank page, the new-tab page, or the page of an add-on that replaces it). **When nothing loaded is left, closing opens a new tab** instead of loading an unloaded one (settings → tabs →
"open a new tab instead…"; with it off, the most recent unloaded tab is used). Firefox cannot be told to open a new tab on close, only to prefer a tab, so in that last case it wakes an unloaded
tab for an instant; Grove opens the new tab (in the folder you are in, if you are focused into one) and puts that one back to sleep. It looks several times over half a second, since how long Firefox takes varies. Diagnostics → "Closing the tab you are looking at" shows, for each close, where Grove planned to go and where Firefox went. Never a tab of another
panel or folder (those are hidden), never one in another window. Because it is set in advance, it holds however the tab is closed (Ctrl+W, the sidebar, `x`), and the
unloaded tabs are skipped without being loaded. The order is the order you showed tabs since Grove started (Firefox's own `lastAccessed` orders tabs from before a restart).
It looks again whenever something that changes the answer happens: you switch tabs, a tab is unloaded, loaded, closed, hidden or shown. Settings → tabs turns it off.

**Unloading the tab you are looking at** is allowed: a tab that is showing cannot be discarded, so Grove shows the same tab that closing it would, then unloads it. With several
selected (including the one you are on) it goes to a tab that is not among them; if there is no other tab it stays loaded and says so.

Unloaded tabs and bookmarks are different things: an unloaded tab is still a tab (Firefox keeps its entry, its history and its place in the strip), a bookmark
is just a row of text. A bookmark folder opened as saved tabs sits in between: Grove's own rows, no Firefox tab, until you click.

**Icons in the bookmark list.** Firefox gives extensions no bookmark icons, so Grove uses the icon of any open tab on the same site, then the ones it remembers (the last good icon of every site seen in a tab).
A site is a host **and port**, so `localhost:3000` and `localhost:5173` are different apps with their own icon and their own letter tile; the row shows the port too. For sites Grove has never
seen, it looks the icon up in the background when the list loads: the bookmarked page is fetched without cookies, the `<link rel="icon">` it names is read (else `/favicon.ico`) and
checked, a few sites at a time. A site that has none is not asked again for three days. Icons stay known after the tab is closed (inline icons up to 8 KB are kept too). Settings → favicons turns the lookup off (nothing is then fetched); the rest gets a letter tile.

A panel's pinned bookmarks section remembers whether it is folded or open **with the panel** (in Grove's saved data, so it survives restarts and travels in an export), not in the sidebar's browser storage.

**Where you are in the bookmark list.** A dot marks bookmarks that are open in some tab; a bar at the left edge and a heavier title mark the one the tab you are looking at is on (a folded
folder that holds it is coloured). The blue outline marks the one you used last: it follows a click, a double-click, a middle-click, a right-click, a drag (wherever it ends up) and a link dropped in.

### Container rules

A rule maps an address pattern to a container, in the panels and folders you tick (none
ticked = anywhere; a folder includes the folders inside it). There is one rule per pattern;
so the same site cannot go to different containers in different places, but one rule can
cover as many panels and folders as you like. The most specific place wins: a rule for a
folder the tab is in (the nearest folder first), then a rule for its panel, then an
anywhere rule.
Rules saved by earlier versions are merged on upgrade (the old list is kept under
`rulesBefore`, and any rule that had to be dropped is listed in Diagnostics).
Patterns: `example.com`, `=example.com`, `*.example.com`, `example.com/work`
(path prefix), `/regex/`; a pasted address works. Rules apply to every tab,
including tabs already in a container, except tabs you reopened in a container
yourself ("Reopen in container…"). A panel's default container is where tabs
opened in that panel start: tabs Grove opens (the + button, dropped links, searches) go
straight into it, and a new tab you open yourself (Ctrl+T) is swapped for an empty one in it. Firefox does not always
say what a new tab shows (with the new-tab page set to "blank page" it stays about:blank), so a
tab that is still empty after a second, has finished loading, has no opener and is the one you
are looking at counts as a Ctrl+T tab too. (Typing into its address bar in that first second can
lose what you typed; the Diagnostics log says what happened to each blank tab.) If another add-on
replaces the new-tab page, a tab that starts blank and then turns into *that* page (no opener)
is swapped for a fresh empty tab in the container, which Firefox gives that page again. Which page that is, Firefox is asked (`browserSettings.newTabPageOverride`,
read only, the "browserSettings" permission; `modules/newtab.js`): any other page of an add-on, such as its options page opened from about:addons, is an ordinary page and left alone.
A tab that already shows a page, or is loading a link, is not moved by it; a rule for its
address still is. A folder can have a default container too, and its own site rules: right-click the
folder → "Containers for this folder…" sets both (the default for new tabs, and a list of
sites that open in a container while in the folder). The same can be done from Settings
(Panels → Folders, and Container rules). The folder default: it beats the panel's, a subfolder beats the
folder around it, and "No container" is a choice of its own, not "inherit". Tabs that sit
under a tab in a folder count as being in the folder. A rule always beats a default.
Deleting or ungrouping a folder removes it from the rules that named it, and a rule that was
only for that folder goes with it. Export and import carry folder containers and folder rules
(folders are matched up inside the file, containers by name). The settings page has a tester
("what happens for this address in this panel or folder?") and a log of recent routing decisions.

## Search engines

Firefox gives an extension no way to read the address of a search engine you added, or to add, change or remove one (the search API lists names and runs a search, nothing more),
so Grove keeps **its own list** (Search engines on the settings page): a name, a keyword and an address with `%s` where the search goes. It is saved with Grove's data, so it travels in
**Export & import → Export JSON** and in the automatic backups (it is added back on import, never replacing an engine that is already there), and **Download engines (JSON)** exports it alone.

Filling it: add engines by hand; **import Firefox's own file**: about:support → Profile Folder → Open Folder → `search.json.mozlz4` (the engines you added, with their keywords, icons and
parameters; engines Firefox ships are left out unless you tick the box; engines that search by POST cannot be opened as a link and are listed as skipped; Firefox keeps keywords as `@wiki`, and a box, ticked by default, makes them `wiki` as Grove's are; untick it to keep the @); an **OpenSearch** `.xml`;
or a Grove engines file. "What Firefox lists" shows Firefox's own names, keywords and icons (all an extension can see) and which of them Grove lacks, with a shortcut to add the address.

Using it: press **`Alt+O`** ([above](#search-the-web-without-opening-a-tab-first)); or in the **address bar** type `gs`, a space, the engine's keyword, a space and your search (`gs wk red panda`; suggestions list your engines; Enter opens it where the address
bar says: this tab or a new one). **Text dropped on the sidebar** searches with the engine chosen on that page (default: Firefox's engine), and with a keyword at the start of the text if
Settings → engines says so. The **arrow beside “New tab”** in the sidebar (or a right-click on the button) lists your engines: pick one, type what to look for, and the search opens in a new tab in the panel you are in (`sidebar/ui/new-tab-menu.js`). Your keywords do not work as bare keywords in Firefox's address bar: only an add-on's own prefix can be used from here.

It is a module of its own (`src/modules/engines.js`, `src/lib/engines.js`, `src/lib/mozlz4.js`, `src/options/engines-ui.js`): it depends on settings only, and reaches the rest through commands and
the hooks `search:query`, `io:export` and `io:import`. Removing it is deleting its line in `modules/index.js`, the `omnibox` key in the manifest, and its section on the options page.

## Private browsing

Allow Grove in private windows (about:addons → Grove → Run in Private Windows). Private windows get a
space of their own, kept apart from the normal one in both directions:

- A private window has its own panel ("Private", more can be added), and its own folders, notes and tabs, with
  drag and drop, search and the rest. It shows a small "Private" mark and a purple line under the panel bar.
- The normal space (panels, folders, notes, tabs) never appears in a private window, and the private space never
  appears in a normal one. Nothing can be moved between them.
- The private space exists **in memory only**: never written to storage, sessions values, the favicon cache, the
  diagnostics log, exports or automatic backups. Note texts written in a private window are kept in memory too.
- It ends with the last private window: its panels, folders and notes are removed along with its tabs, as Firefox
  forgets the window itself. Closing one of several private windows leaves the space in place.
- Importing never touches it. Container rules and panel default containers do not apply (private windows have no containers).
- Versions before 0.8.0 saved private tabs, and 0.8.0 still showed normal folders in private windows; entries saved
  by earlier versions stay until you delete them.

## Architecture

```
src/core/       kernel (module loader), events, hooks, commands, store
src/lib/        pure logic with no browser APIs (tree.js, rules.js)
src/modules/    one file per feature; index.js is the list that gets loaded
src/sidebar/    UI (talks to background only through the bridge)
src/search/     the search box that drops down from the toolbar button
src/options/    settings, rules, export/import page (one section at a time, chosen by the nav and kept in the address, `views.js`; engines-ui.js: the search engines section, self-contained)
```

Four primitives, and modules use only these to talk to each other:

- **commands** `commands.register("x:do", fn)` / `commands.run("x:do", args)`.
  The public API. The UI, shortcuts and other modules all use it.
- **events** `bus.on("tab:created", fn)` / `bus.emit(...)`. Notifications.
- **hooks** `hooks.tap("tab:placement", (value, ctx) => newValue)`. A pipeline
  that lets a module change a decision made elsewhere. Besides placement and the sidebar's state/menu, `search:query` (text dropped on the sidebar), `io:export` and `io:import` let a module add its own data to a search or a backup.
- **store** persisted state, one top-level key per module.

A failing module, listener or hook is logged and skipped; it never takes the
rest down. A module whose dependency failed is skipped too.

### Writing a module

```js
// src/modules/autocollapse.js
export default {
  name: "autocollapse",
  deps: ["tree", "settings"],
  setup({ bus, commands, modules }) {
    modules.settings.register("autocollapse", {
      enabled: { type: "boolean", label: "Collapse branches when I leave them", default: false },
    });
    bus.on("tab:activated", ({ nodeId }) => { /* ... */ });
    commands.register("autocollapse:now", () => { /* ... */ });
  },
};
```

Add it to `src/modules/index.js`. Its settings show up in the settings page
automatically. See `test/integration.test.js` ("extensibility") for a module that
changes tab placement and adds a context-menu item using hooks only.

Extension points currently defined:

| Hook | Purpose |
|---|---|
| `tab:placement` | change which panel/parent/position a new tab gets |
| `tree:move` | change or veto a move (return `null` to veto) |
| `ui:menu` | add context-menu items for a row |
| `ui:state` | add data to the state sent to the sidebar |

Other things a module can use: `modules.diagnostics.log(kind, data)` to show
decisions on the settings page, and the `tree:removed` / `window:viewChanged` events.

## Data model

One flat map `nodes[id]` of `{ type: "tab" | "folder" | "note", panelId, parentId, order, collapsed, ... }`.
Data saved by older versions is repaired on startup (`normalize`).
Tabs are stamped with their node id using `sessions.setTabValue`, so after a
restart or session restore each browser tab is matched back to its exact node.
Tabs from a closed window stay in the tree as greyed "ghosts" for 10 minutes
(configurable) and are re-linked when reopened.

## Tests

```
npm test
```

Export/import is tested as a round trip into a second profile whose container ids differ.
Unit tests cover the tree algorithms, rule matching, module ordering, hooks.
Integration tests run the real modules against an in-memory fake of the
Firefox API (`test/fake-browser.js`): panels, hiding, reroutes, restart,
export/import, the UI bridge, third-party modules.
The fake is not Firefox. Real-browser behaviour is the thing to check first.

### Backups

Automatic backups (Settings → backup) are off by default, and the two are independent,
so use either or both. *Keep one file up to date* rewrites a single file shortly after
anything changes; you choose its name (default `grove-latest.json`, `.json` is added if you
leave the extension off). *Also save a timestamped copy* adds a dated file every so often
and deletes the oldest beyond "keep". Each skips the write when nothing changed. Firefox only lets an extension save inside its Downloads
folder, so the setting is a folder name there (`Grove`, `Backups/Grove`). To land the
files somewhere else, point Firefox's download folder at it. Import is always manual.

A full export holds your tabs, panels, rules, search engines, bookmarks, every Grove setting, and any keyboard shortcut you
changed (Firefox stores those, so Grove reads them from it and sets them again on import).

Automatic saves are kept out of Firefox's download list (setting *quiet*, on by default): each one is
removed from the list as soon as it is done, and the file stays on disk. That keeps the toolbar's
download panel from filling up with every save. Timestamped copies are hidden only when "keep" is 0,
because Firefox can delete a file only through the entry that created it; with a number above 0 the
copies you keep stay listed. Saves you start by hand are always listed. An extension cannot stop
Firefox from flashing the downloads button when a save starts; if the panel opening by itself bothers you,
`browser.download.alwaysOpenPanel` = false in about:config should stop that (from memory, not checked here).

### Search

The magnifier in the toolbar (or Ctrl+F, or `/` while the sidebar has the focus and you are not typing) opens a search field;
it stays out of the way until then. What it searches depends on where you are: the whole panel,
or, inside an open folder, that folder with everything under it, subfolders included and
collapsed branches too. A tab matches on its title, a title you gave it, or its address
(percent-escapes are read, accents and case are ignored); a folder or note on its name.
Pinned tabs are not searched, and note text is not either (only the note's title).

Every word has to match, and `AND` between terms means the same, so `github AND pull` finds a page
whose address has github and whose title has Pull. Put words in "quotes" to keep them together as
a phrase, and quote `"and"` to search for the word itself. Results are listed in tree order with
the matched words marked and, on the right, the folder each is in (or the site). Up/Down move
the highlight, Enter opens it, Esc closes the search. Going into a folder from the results ends it.

### Importing

Each panel in the file goes to exactly one panel here, and no two go to the same one: first a
panel with the same id (the same profile, or a restored one), else one with the same name that
no other panel in the file has already taken, else a new panel. So two panels that share a name stay two
panels. Panels are created before their tabs, and the whole file is read and checked before anything
here is changed, so a damaged file is refused, or skipped entry by entry, and never half-applied.

### Dropping links

Text with no link in it, dragged in from a page, is searched for with your default search
engine (or your own, see Search engines), in a new tab at the drop place. By default it opens in the background, so you stay on what
you were reading; two settings (Settings → tabs) say whether a dropped **link** and dropped **text** switch to the new tab. A drop
into a panel or folder you are not looking at never switches. Links, bookmarks and downloads dragged into the sidebar open at the spot you drop on
(inside a folder, under a tab, or in another panel's list; dropped on a panel tab they
open at the end of that panel). A file dragged from the desktop cannot be opened this
way: Firefox gives pages the name of such a file but not where it is. Drag it from the
Downloads panel instead, which gives a `file://` address.

Dropped on an **empty tab** (a blank page, the new-tab page, or the page of the add-on that replaces it), anywhere on its row, the first link or the search goes into that tab
instead of opening a child under it. A search that Firefox leaves empty (it can lose a search handed to a tab that is still loading) is asked for again once; if it still does not start,
Grove says so and leaves no empty tab behind.

## Known limits

- Split view: Firefox 149+ tells extensions which tabs share a split view (Grove marks them),
  but there is no extension API to create or remove one yet (Mozilla bug 2016928), so Grove cannot open a tab in split view.
- After a restart Firefox restores tabs unloaded. Grove wakes the ones that were loaded when you left, one at a time
  (setting "tabs.restoreLoaded"), using `tabs.reload`, and falls back to navigating to the tab's address. Unverified in a real browser.
  While the browser reports being offline Grove waits and loads them when the connection returns: loading a page
  with no connection would only replace it with an error page. Firefox cannot be told to load a page from its cache
  while offline, so a page can only be "loaded" with a connection.
- Not in yet: a pinned section in the sidebar
  (pinned tabs stay in Firefox's own strip and are shared across panels), dragging a
  tab out of the sidebar into another window, sync between devices.
- Opening an empty folder opens one blank tab inside it (Firefox needs a visible tab).
- Container rerouting reopens the tab, so a navigation that must change
  container loses the old tab's history (the old tab is kept if it had a page).
- Link hints look at up to 200,000 elements, for at most 0.4 s, in page order: on a page far bigger than that (a feed scrolled for a long time), what is
  on screen far down may get no label.
- Which tab follows a close relies on Firefox honouring a tab's successor (documented, but checked only against the fake browser here). If a close still lands on an
  unloaded tab, a note of which tabs were open (and which unloaded) pins it down.
- **Keys, hints and find on `file:` pages need a switch of yours (Firefox 153 and later).** Firefox keeps every add-on out of local files until you turn on, for that
  add-on, "Access local files on your computer" (about:addons, choose Grove, Permissions and data). It is per add-on, so another add-on having it on does not help, and an
  add-on cannot turn it on for you. Until then nothing of Grove runs on a `file:` page. (Firefox's built-in PDF viewer runs no add-on scripts at all, so a PDF has no page keys either way; the sidebar's keys work everywhere.)
- Private windows: see "Private browsing".
- The tests run against an in-memory fake of the Firefox API, not Firefox itself.
