# Security

This document describes how Web Panels is built and what that does and does not protect against. Its purpose is to let you judge the mod for yourself. It is not a claim that the mod is "secure".

**In short:**
- **The concern:** Zen said it removed its web panels because "Scripts could potentially escape the parent sandbox through JS events in web panels", citing [Mozilla bug 1935985](https://bugzilla.mozilla.org/show_bug.cgi?id=1935985). We read that as browser-side code turning page data into script. The store review did not name a different concern.
- **Does this mod turn page data into script in the browser window?** We found no place where it does. It builds its UI without HTML strings or inline handlers.
- **Do panel pages run anywhere special?** No. Each panel is an ordinary Firefox tab, in the same kind of sandboxed content process as any other tab.
- **Do pages get extra privilege?** No. Every address the mod loads is loaded with the site's own principal, never the system principal.
- **Main limits:** the mod itself runs with full browser privileges, like every Sine JavaScript mod. It has not been fuzzed. While a panel is open, the URL bar describes the panel and not the highlighted tab.

This document covers version 0.5.0. Measurements were taken on Zen 1.22.3b and 1.23b (Gecko 157) on Windows 11 between 2026-10-02 and 2026-10-05, on Zen 1.22.1b on Linux on 2026-11-28, and on Zen 1.27.1b (Firefox 162) on Linux on 2026-12-23. Each one names its version.

## Reporting a vulnerability

Please do not put vulnerability details in a public issue. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability). If that option is not available, open an issue that only asks for a private contact, and one of the maintainers will reach you. The maintainers are Tom Bar-Gal (@dehyde, author and UX) and Diego Rueda (@akunito, technical maintainer). This is a volunteer project; expect an answer within one to two weeks.

## Threat model

Web Panels is a Sine mod. Like every Sine JavaScript mod, its scripts run in the browser's privileged chrome window (`chrome://browser/content/browser.xhtml`) with full chrome privileges, so a bug in the mod is a bug in the browser.

The property the mod aims for is this: **a web page shown in a panel must not gain anything it would not have as an ordinary tab.** That means no extra privilege, no way to run code in the parent process, and no way to make the browser load something an ordinary page could not.

Out of scope:
- a compromised Sine installation;
- another privileged mod;
- a tampered profile (`prefs.js`, `sessionstore`);
- a compromised content process, which can already send any IPC message.

## Why Zen removed native web panels, and what that has to do with this mod

Zen 1.11b removed its built-in web panels. According to Zen's release notes, the removal was "due to security concerns and difficulties in maintaining it", in the same release that "increased security by following Mozilla's new guidelines for parent process event handling". When this mod was first submitted to the Sine store ([sineorg/store#1037](https://github.com/sineorg/store/pull/1037)), the reviewers asked whether it addressed those concerns. They did not name a specific one, so this section does.

The guidelines Zen refers to are Mozilla's parent-process script hardening, tracked as [meta bug 1935985](https://bugzilla.mozilla.org/show_bug.cgi?id=1935985) ("Enforce strict script-security in the parent process"). It puts a Content Security Policy on `browser.xhtml` that forbids inline scripts and inline event-handler attributes (`on…="…"`), and moves the browser's own UI to `addEventListener`. The motivating case was a Pwn2Own sandbox escape ([bug 1782102](https://bugzilla.mozilla.org/show_bug.cgi?id=1782102)): a compromised content process got the parent to run `tab.setAttribute(name, data[name])` with an attacker-chosen `name="onoverflow"`, turning attacker data into script running in the parent.

Two clarifications:
- **Our reading is that the core issue is chrome-side code that turns data into script** (inline handlers, runtime `on…` attributes, string-built markup), not the mere presence of remote content. Zen's native panels were remote content in their own process too.
- **We found no CVE or published Zen advisory specific to web panels.** Zen's explanation, [quoted by a member of the project](https://github.com/zen-browser/desktop/issues/7335#issuecomment-2781474049), was "Scripts could potentially escape the parent sandbox through JS events in web panels", with a link to the same bug 1935985.

So the relevant questions for any web-panels mod are:
1. Does its chrome-side code turn data into script?
2. Does it route page content anywhere other than Firefox's normal, sandboxed tab pipeline?
3. Does it load anything with more privilege than the page needs?

The sections below answer them.

## How the mod is built

**Panels are ordinary tabs.** Each panel is a normal `gBrowser` tab:
- created with `gBrowser.addTab`;
- hidden from the tab strip with `gBrowser.hideTab`;
- displayed by moving Zen's `deck-selected` class onto that tab's own `.browserSidebarContainer`.

The mod never creates a `<browser>` element of its own, never makes one non-remote, and never puts a web page into the chrome document (site icons are shown there as images, see "Favicons" below). A panel's page therefore runs exactly where an ordinary tab's page runs. That is also why extensions and password managers work inside panels.

Measured on Zen 1.22.3b with a Gmail panel: the panel's browser was `remoteType = "webIsolated=https://google.com"` (Fission's site-isolated process) and `contentPrincipal.origin = "https://mail.google.com"`. On Zen 1.27.1b a panel on a local test site gave the same result: a `webIsolated=` content process, not the parent, and the site's own principal.

**No data becomes script in chrome.**
- The chrome-side code contains no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, `createContextualFragment`, `DOMParser`, `loadSubScript`, inline `on…` attributes or `oncommand`.
- All UI is built with `createElement`, `setAttribute` and `textContent`. Page-derived strings (titles, URLs) only ever go into `textContent` or attribute values.
- Elements the mod builds get their attributes through one helper, `setElementAttributes`, which refuses any `on…` name outright and has its own test. Elsewhere the code calls `setAttribute` directly, always with a literal name written in the source (`aria-label`, `active`, `unread-count`, …); no attribute name ever comes from a page, a pref or a message.
- Menu items and buttons use `addEventListener`.

**The mod never uses the system principal to load an address.** Every page load for which the mod supplies the URL uses the destination site's own content principal, built by `loadPrincipalFor(url)`:
- panel creation;
- Home;
- the Split View pin;
- Open in New Tab;
- returning a restored panel to its site;
- the finder's search.

`loadPrincipalFor` returns nothing for anything but `http:`/`https:`, so `javascript:`, `data:`, `file:`, `about:`, `chrome:`, `view-source:`, `blob:` and `moz-extension:` URLs cannot be loaded at all. The loads go through `addTab`, `openWebLinkIn` (never their `Trusted` twins) and, for Home and the restore check, the panel browser's `loadURI`, always with that principal.

Back, Forward and Reload are not on that list on purpose: they call the panel browser's own `goBack`, `goForward` and `reload`, which replay the page's session history with the principals Firefox recorded for it, exactly as in an ordinary tab. The mod supplies no URL and no principal for them. A panel tab restored from a session begun on a version before 0.5.0, which could still use the system principal, may have history entries recorded with it until the panel is reopened in a new tab.

Earlier versions used the system principal. In our measurement, Zen 1.23b already refused an HTTP redirect from a panel's site to `file:`, `about:`, `chrome:`, `view-source:` or `data:` with either principal, so this was not an exploitable hole there. On Zen 1.27.1b, with the current code, HTTP redirects from a local test site in a panel to `file:`, `about:`, `chrome:`, `view-source:`, `data:`, `javascript:` and `resource:` addresses did not load either. Dropping the system principal is least privilege: it does not rely on those other checks staying in place.

**URLs.**
- Panel URLs are normalised and allow-listed to http(s) before they are stored or loaded. A host name or IPv4 address typed with a port and no scheme (`localhost:8080`, `192.168.1.1:8080`) is read as `http://`, except on port 443; without a port, `https://` is assumed. Userinfo (`https://user:password@host/`, or `user:password@host` without a scheme) is removed first, so it never reaches prefs; startup rewrites any that an older version stored.
- In the finder, only text with the shape of an http(s) address opens, by the same rules, in a new tab with the destination's own principal. A name with a port (`nas:8080`) has the same shape as a user name with a numeric password, so it is not opened: the row asks for `http://` (`https://` for port 443) in front. So does a name with a dot (`mail.example:8443` looks like `first.last:12345`); only `localhost`, `*.localhost` and IP addresses need no scheme. A name without a dot gets the same answer when its path has a `:` or an `@`. Text that starts with `something@host` (`user:password@host`, `https://user@host`) does not open, not even without the sign-in, because the host could be the end of the password. Other text that looks like it holds a user name and password (`user:password`, `user: password`, an email address followed by a password) is neither opened nor searched. The rest is a search: the default search engine (in a private window, the private default) builds the URL, and the result is loaded only if it is http(s).
- A private window keeps where its panels were in memory until it closes; it neither reads nor writes the remembered URLs saved in prefs. If the mod cannot tell whether a window is private, it treats it as private here and when choosing the search engine. In a normal window, a panel only remembers a page as "where it was" if it is on the origin of the panel's current URL in prefs, so a window still showing the old site cannot write it back. Editing a panel to another site forgets it, and a remembered URL on another origin is never reopened. A panel restored from the session on another site's page (an auth provider, a followed link) is sent back to its own site once. The check runs when the window reclaims its restored panel tabs, because a tab that has not loaded yet already reports its saved URL (measured on Zen 1.22.1b on Linux, 2026-11-28), or on the first real page load if the tab reports `about:blank`. Its own site is read from the panel list saved in prefs at that moment, not from the window's copy.
- Every window observes the panel list in prefs and redraws its rail when it changes. When a panel's URL moves to another origin in one window, the other windows forget the page name they took from the old origin and close their tab for that panel unless its current page is on the new origin, so a tab restored earlier cannot keep the old site. A change within the same origin leaves those tabs where they are. A restored tab whose panel no longer exists is closed when the window reclaims restored tabs; a panel deleted later has its tab closed in every window, and an open panel closes with it.

**Permission prompts, fullscreen and the URL bar use Firefox's own UI.** While a panel is open, its tab is `gBrowser.selectedTab`. That means:
- Camera, microphone, location and notification prompts from the panel appear in the URL bar, attributed to the panel's site.
- Only the open panel can enter DOM fullscreen, with Firefox's own warning.
- A closed panel's prompts wait, queued by Firefox, until that panel is opened.

On Zen 1.27.1b we ran one local test page behind an open panel. While it kept calling for focus, two simulated key presses went to the panel and not to it; its fullscreen and pointer-lock requests were refused; and its location prompt appeared only after the panel was closed.

The mod does not reimplement any of this.

**The Escape frame script.** To let a page close its own preview with Escape before Escape closes the panel, the mod loads one small frame script (`scripts/web-panels-escape-frame.js`) into panel browsers only, never into ordinary tabs.
- It runs privileged in the panel's content process and reads the page only through Xray wrappers: a hit test at the viewport centre before and after the key, and whether `[role=dialog]` / `aria-modal` / `<dialog open>` elements are visible.
- It sends two booleans and two counts.
- Chrome reads one of them, `consumed === true`, and only to decide whether to close the panel, and only while an Escape that chrome itself saw is pending for the open panel's browser.
- A page cannot call into it or forge its message.
- If the script is missing or fails, chrome closes the panel after 400 ms as it always did.

It is a frame script and not a `JSWindowActor` for historical reasons. Our actor attempts were refused in web content processes on Zen 1.22.3b and 1.27.1b. The 1.27.1b ones did not set `safeForUntrustedWebProcess`, which Firefox requires there; we have not yet tried an actor with it.

**What is stored.** Settings and panel data are stored in `sine.web-panels.*` prefs, and each panel tab also carries its panel id in Firefox's session store. The prefs hold:
- the panel list (http(s) URLs and names you chose);
- the enabled and collapsed flags, width, shortcut modifier, navigation order, and resizer colour (validated before it becomes CSS);
- per panel, the last same-origin URL, from normal windows only.

The mod stores no cookies, no form data, no page titles, and no credentials in URLs (userinfo is removed, see above). A remembered URL can still carry whatever the site itself puts in its path or query, see "Last-visited URLs" below. The site name the finder matches ("Gmail" for `mail.google.com`) is taken from the tab title and kept in memory for the session only; a name that should survive a restart is the one you type in Edit. Firefox's own session store keeps every tab's title, panels included, as it does for any tab.

Saving a panel from a private window (Add, Edit, "Add to Web Panels", "Set current page as home") writes that address, path and query included, to the panel list all windows share, as a bookmark would. "Set current page as home" there does not clear the page normal windows remember for that panel, so they may still open on it until you press Home.

## What this does not cover

Read this part before relying on the mod:

- **Full chrome privileges.** As with every Sine mod, the code runs with full chrome privileges. Review it, or trust whoever did.
- **Trust indicators are split while a panel is open.** The URL bar, identity block, padlock and permission prompts describe the panel, while the tab strip still highlights the page behind it. Typing in the URL bar navigates the panel, and Ctrl+W closes the panel's tab. The page behind stays visible, so do not read the URL bar as describing it.
- **The page behind keeps running as if visible.** It is kept active, so it is not throttled like a background tab.
- **Panels have no tab-strip presence.** A panel playing audio shows no audio indicator. Camera and microphone use still show Firefox's global sharing indicator.
- **Closed panels keep running.** Closing a panel hides its page; it stays loaded until its tab is unloaded or closed.
- **Closed panels wait to prompt.** Permission prompts from a closed panel appear only when you next open it.
- **Last-visited URLs** from normal windows are kept per panel in `prefs.js`, readable in `about:config`. Clearing the browsing history does not remove them. They are the same kind of URLs Firefox's session store keeps for normal tabs, but they can contain identifiers. Versions before 0.5.0 also stored URLs visited in private windows; such an entry stays, and the panel opens on it in a normal window, until the panel visits another page on its site there, goes Home there, is moved to another site or is deleted. A panel deleted from a private window loses its entry when a normal window is open and other panels remain, otherwise when a normal window next opens.
- **Private windows share the panel list** with normal windows: the same panels appear in both.
- **Passwords typed in the finder.** Recognising a sign-in is a guess from the shape of the text, and it can miss one. Not recognised and searched, among others: a user name and password with only a space between them (unless the text is just an email address and one more word), `bob: my password` (a password with spaces), and `name:password` without an `@` among three or more words. Not recognised and opened as an address, among others: a lone word, `http://user:12345`, a password with a slash after a name with a dot (`first.last/secret@host`), and a sign-in pasted after an address: `user:password` when the address has a query, `user: password` when it starts with `http(s)://` and has a path after the first slash. Opening one sends its host name to a DNS server, and the rest to that host if it exists.
- **Containers.** The mod does not choose a container. Zen opens a panel's tab in the container of the active workspace or of a matching routing rule, and the rail does not show which one, so the login a panel uses depends on where it was first opened.
- **Favicons.** The rail shows the icon of the panel's tab, or the one Firefox has stored for the page. The mod does not request icons from sites itself; versions before 0.5.0 could fall back to fetching `/favicon.ico`. Icon images other than SVG are still decoded in the parent process, as Firefox's own tab icons are.
- **A page can keep its panel open when you press Escape.** If the element at the centre of the page changes on every Escape, the mod takes that as the page closing its own preview. Clicking outside, the rail button and Ctrl+W still close it.
- **Escape in out-of-process iframes.** If you press Escape inside a cross-origin iframe in a panel, the frame script does not see it, and the panel closes after 400 ms.
- **Deprecated API.** Frame scripts (message managers) are a deprecated Firefox API. If they are removed, Escape handling falls back to the timeout; nothing else depends on them.
- **Zen internals.** The mod drives undocumented Zen internals (`deck-selected`, `gZenViewSplitter`, `hideTab`). A Zen update can change them without notice. Zen 1.27.1b did: it moved the open panel over the rail, fixed in 0.5.0. We do not test every Zen release before it ships. The failures we have seen were broken behaviour, and we cannot promise a future one will never be security-relevant.
- **Not fuzzed.** Nothing here has been fuzzed. The checks are code reading, AI-assisted reviews separate from the writing of the code, the Firefox sources, and the measurements quoted above, which include a few test pages written to misbehave but no systematic attack.
- **Updates are not signed.** Sine downloads the mod from GitHub, and we saw no signature check in its code (engine 2.3.4.1c). Installed from the store, you get the commit the store lists, and a new one arrives through a pull request in the store's repository. Installed from the repository URL, you get whatever its branch holds, so whoever controls the repository controls code that runs with browser privileges.
- **Another mod in this repository.** `tidy-pinned-folders/` is a separate privileged mod that this document does not cover.

## Checking it yourself

- **Tests:** `node --test scripts/tests/*.mjs` runs the suite. `scripts/tests/security.test.mjs` covers:
  - the URL allow-list for loads;
  - the private-window origin attributes;
  - the `on…` attribute refusal;
  - a source check that no shipped script asks for `getSystemPrincipal`, `addTrustedTab` or `openTrustedLinkIn`.

  `scripts/tests/controller.test.mjs` covers private windows leaving the remembered URLs in prefs untouched, the finder not searching for text that looks like a user name and password, rail icons never coming from a request to the panel's site, and the stored state: no page title fragment at rest, userinfo removed on edit and at startup, a cross-origin edit forgetting the old location, a restored panel returning to its own site, and a second window following an add, a move to another origin, a same-origin change and a deletion made in the first.
- **Dangerous sinks:** `grep -nE "innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|DOMParser|loadSubScript|oncommand|getSystemPrincipal" scripts/*.mjs scripts/*.js` should print nothing.
- **Process and principal:** with a panel open, the Browser Toolbox shows its `<browser>` with a `webIsolated=` remote type and the site's own `contentPrincipal`. So does `about:processes`.
