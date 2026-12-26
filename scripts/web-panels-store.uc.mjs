export const PANEL_TYPE = "panel";
export const SEPARATOR_TYPE = "separator";
export const MIN_PANEL_WIDTH = 320;
export const DEFAULT_PANEL_WIDTH = 420;

// Panel geometry.
//
// Ported from Tom Bar-Gal's ai/local-hardened-baseline branch, which solved
// this properly: the panel's maximum width has to come from the page viewport
// Zen actually gives the content, not from window.innerWidth. innerWidth is
// the whole chrome window, so Zen's left tab sidebar is never subtracted and
// the panel is free to grow over it.
//
// Both functions are pure so the arithmetic can be tested without a browser —
// the measuring is the caller's job.
export const PANEL_VIEWPORT_INSET = 8;
export const PANEL_VIEWPORT_MAX_WIDTH_RATIO = 0.95;
// The navigation controls sit just outside the panel frame. Reserve their
// whole footprint while clamping so a narrow panel cannot push them into
// Zen's sidebar. This stays deliberately in sync with the 34px Glance-size
// control, 8px resizer target, and 4px gutter in the stylesheet.
export const PANEL_CONTROL_LANE = 46;

function positiveNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function finiteNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

// Intersect a measured rect with a fallback viewport, so a missing or nonsense
// measurement degrades to the window rather than to zero.
export function calculateWebPanelViewportGeometry(rect, fallbackViewport = {}) {
  const top = finiteNumber(rect?.top, 0);
  const left = finiteNumber(rect?.left, 0);
  const width = positiveNumber(rect?.width, positiveNumber(fallbackViewport.width, 1));
  const height = positiveNumber(
    rect?.height,
    positiveNumber(fallbackViewport.height, PANEL_VIEWPORT_INSET * 2)
  );

  const fallbackTop = finiteNumber(fallbackViewport.top, top);
  const fallbackLeft = finiteNumber(fallbackViewport.left, left);
  const fallbackWidth = positiveNumber(fallbackViewport.width, width);
  const fallbackHeight = positiveNumber(fallbackViewport.height, height);

  const visibleTop = Math.max(top, fallbackTop);
  const visibleBottom = Math.min(top + height, fallbackTop + fallbackHeight);
  const visibleLeft = Math.max(left, fallbackLeft);
  const visibleRight = Math.min(left + width, fallbackLeft + fallbackWidth);
  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  const visibleWidth = Math.max(0, visibleRight - visibleLeft);

  const unreservedMaxWidth = Math.max(1, Math.floor(visibleWidth * PANEL_VIEWPORT_MAX_WIDTH_RATIO));

  return {
    top: visibleTop + PANEL_VIEWPORT_INSET,
    height: Math.max(0, visibleHeight - PANEL_VIEWPORT_INSET * 2),
    // The page's visible width bounds the panel itself, but the controls also
    // occupy a lane on the page side of the frame. Clamping only the panel
    // here would still let that lane cover Zen's sidebar in a narrow window.
    maxWidth: Math.max(1, unreservedMaxWidth - PANEL_CONTROL_LANE),
    unreservedMaxWidth,
  };
}

// Turn a measured rect into a maximum, or null when the measurement cannot be
// trusted. Two ways it cannot: no rect at all (nothing laid out yet), or a
// maximum below the minimum panel width — which never means "the window is
// tiny", it means we measured the wrong element. Trusting either would be
// worse than not clamping: falling back to the whole window is how the panel
// ends up over Zen's sidebar, and a maximum under the minimum pins every
// clamp to a single value and freezes the resizer.
export function panelMaxWidthFromViewport(rect, fallbackViewport, minWidth = MIN_PANEL_WIDTH) {
  if (!rect || !(Number(rect.width) > 0)) {
    return null;
  }

  const { maxWidth, unreservedMaxWidth } = calculateWebPanelViewportGeometry(rect, fallbackViewport);
  // Validate the measurement before accounting for the control lane. A real
  // 400px page may sensibly leave 340px for the panel, while a 100px rect is
  // still a bad measurement and must not freeze the resizer.
  return unreservedMaxWidth >= minWidth ? maxWidth : null;
}

// The minimum yields to the maximum: on a window too narrow for MIN_PANEL_WIDTH
// a panel that overflows the viewport is worse than one below its floor.
export function clampWebPanelWidth(width, maxWidth, minWidth = MIN_PANEL_WIDTH) {
  const safeMax = Math.max(1, Math.floor(Number(maxWidth) || 1));
  const safeMin = Math.min(
    safeMax,
    Math.max(1, Math.round(Number(minWidth) || MIN_PANEL_WIDTH))
  );
  const requested = Number.isFinite(Number(width)) ? Math.round(Number(width)) : safeMin;
  return Math.min(safeMax, Math.max(safeMin, requested));
}

const PREFS = Object.freeze({
  enabled: "sine.web-panels.enabled",
  collapsed: "sine.web-panels.collapsed",
  width: "sine.web-panels.width",
  items: "sine.web-panels.items",
  shortcutModifier: "sine.web-panels.shortcut-modifier",
  navigationOrder: "sine.web-panels.navigation-order",
  lastUrls: "sine.web-panels.last-urls",
  // Written by versions before 2026-11; now only ever cleared (scrubTitles).
  lastTitles: "sine.web-panels.last-titles",
  resizerColor: "sine.web-panels.resizer-color",
});

// The resize handle's colour is the one setting that becomes CSS, so it is
// validated rather than trusted. Empty means "follow the theme", which is the
// default and the way back from any custom value.
//
// Hex and bare identifiers cover named colours; the functional forms are
// allowed with a deliberately narrow character set. No quotes, semicolons,
// braces or url() get through, so nothing here can escape the declaration it
// is written into.
const COLOR_FUNCTIONS = "rgba?|hsla?|hwb|lab|lch|oklab|oklch";
const COLOR_PATTERNS = Object.freeze([
  /^#[0-9a-f]{3,4}$/i,
  /^#[0-9a-f]{6}$/i,
  /^#[0-9a-f]{8}$/i,
  /^[a-z]+$/i,
  new RegExp(`^(?:${COLOR_FUNCTIONS})\\([0-9a-z%.,\\s/+-]*\\)$`, "i"),
]);

// Zen stamps :root[zen-right-side="true"] when its sidebar is on the right, and
// the rail takes the side the sidebar is NOT on. The inversion is the whole
// point and is easy to get backwards in a refactor, so it lives here where a
// test can hold it still.
export function webPanelSideForSidebar(zenRightSide) {
  return String(zenRightSide) === "true" ? "left" : "right";
}

export function normalizeResizerColor(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return "";
  }

  return COLOR_PATTERNS.some(pattern => pattern.test(trimmed)) ? trimmed : "";
}

// "accel" is the platform's primary modifier: Cmd on macOS, Ctrl elsewhere —
// the same concept Gecko uses for key elements, so a single setting is correct
// on every platform.
export const SHORTCUT_MODIFIERS = Object.freeze([
  "disabled",
  "accel",
  "accel+alt",
  "accel+shift",
  "alt",
  "alt+shift",
]);

export const DEFAULT_SHORTCUT_MODIFIER = "accel+alt";

export const NAVIGATION_ORDER_HISTORY_FIRST = "history-first";
export const NAVIGATION_ORDER_HOME_FIRST = "home-first";
export const NAVIGATION_ORDERS = Object.freeze([
  NAVIGATION_ORDER_HISTORY_FIRST,
  NAVIGATION_ORDER_HOME_FIRST,
]);
export const DEFAULT_NAVIGATION_ORDER = NAVIGATION_ORDER_HISTORY_FIRST;

export function normalizeNavigationOrder(value) {
  return NAVIGATION_ORDERS.includes(value) ? value : DEFAULT_NAVIGATION_ORDER;
}

// Values written before the setting became platform-neutral.
const LEGACY_SHORTCUT_MODIFIERS = Object.freeze({
  ctrl: "accel",
  "ctrl+alt": "accel+alt",
  "ctrl+shift": "accel+shift",
});

export function normalizeShortcutModifier(value) {
  const migrated = LEGACY_SHORTCUT_MODIFIERS[value] ?? value;
  return SHORTCUT_MODIFIERS.includes(migrated) ? migrated : DEFAULT_SHORTCUT_MODIFIER;
}

function generateId(prefix = "item") {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 100000)}`;
}

// Schemes that are never a web page, even when what follows reads as a port or
// a sign-in ("javascript:1", "mailto:bob@example.com"). Any other scheme needs
// no entry: it is refused unless the text is host:port or user:password@host.
const NON_WEB_SCHEMES = new Set([
  "about", "blob", "chrome", "data", "file", "jar", "javascript", "mailto", "moz-extension",
  "moz-icon", "page-icon", "resource", "sip", "sips", "sms", "tel", "view-source", "xmpp",
]);

// A host and port typed without a scheme. Firefox's address bar assumes http://
// for these (URIFixup.sys.mjs, read in Firefox 162), so this does too. The
// pattern is its possiblyHostPortRegex, which tells "localhost:8080/admin" from
// a scheme, with two differences: names may hold an underscore, and no spaces
// after the port, so "ratio:16/9 screens" stays a search.
const HOST_AND_PORT = /^[\w-]+(?:\.[\w-]+)*:\d{1,5}(?:[/?#]\S*)?$/;
// Port 443 is the exception: plain http to the https port gets no page.
const HTTPS_PORT = /^[^:/?#]+:443(?:[/?#]|$)/;

// The "user:password@" in front of a host, up to the last @ before the path.
const SIGN_IN_PREFIX = /^[^\s:@/?#\\]+:[^\s/?#\\]+@(?=[^\s@/?#\\])/;

export function normalizeWebPanelUrl(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    return null;
  }

  // The URL parser reads a backslash as a slash, so in "CORP\\bob:secret@host"
  // the sign-in would become the path, which is not removed. A backslash after
  // the host's own slash is left alone: saved URLs may hold one in the query.
  if (/^(?:https?:[\\/]*)?[^\\/?#]*\\/i.test(trimmed) && trimmed.includes("@")) {
    return null;
  }

  let candidate = trimmed;
  const scheme = /^([a-zA-Z][a-zA-Z\d+.-]*):/.exec(trimmed)?.[1].toLowerCase();
  if (!scheme) {
    candidate = `${HOST_AND_PORT.test(trimmed) && !HTTPS_PORT.test(trimmed) ? "http" : "https"}://${trimmed}`;
  } else if (scheme !== "http" && scheme !== "https") {
    if (NON_WEB_SCHEMES.has(scheme)) {
      return null;
    }
    const signIn = SIGN_IN_PREFIX.exec(trimmed);
    if (signIn) {
      return normalizeWebPanelUrl(trimmed.slice(signIn[0].length));
    }
    if (!HOST_AND_PORT.test(trimmed)) {
      return null;
    }
    candidate = `${HTTPS_PORT.test(trimmed) ? "https" : "http"}://${trimmed}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    // Panel URLs are written to prefs.js in plain text, so userinfo
    // (https://user:password@host/) is dropped rather than persisted.
    url.username = "";
    url.password = "";
    return url.href;
  } catch {
    return null;
  }
}

// For text that would otherwise go to a search engine: does it look like it
// holds a user name and password? A guess that leans towards yes, because a
// search not made costs less than a password sent. The user name may be an email
// address. SIGN_IN_ANYWHERE finds user:password@ without spaces anywhere in the
// text; SIGN_IN_WITH_SPACES allows spaces in the password, but only for the first
// colon and when the text ends with the host and its path. Not recognised, among
// others: a name and password with only a space between them, unless the text is
// just an email address and one more word; "bob: my secret", which reads as prose;
// name:password without an @ among three or more words, or when the name is a
// search operator or a scheme ("from:secret", "data:secret").
const SIGN_IN_ANYWHERE = /(?:^|[\s/])[^\s:/]*:(?!\/\/)\S+@/;
const SIGN_IN_WITH_SPACES = /^(?:[a-z][a-z\d+.-]*:\/\/)?[^:/]*:(?!\/\/)\S.*@[^\s@/?#]+(?:[/?#].*)?$/i;
// "site:medium.com/@bob" is a search operator, not a user called "site".
const SITE_OPERATOR = /(^|[\s"(-])site:[a-z\d-]+(?:\.[a-z\d-]+)+(?=[\s/]|$)/gi;
// The patterns are quadratic (measured in node: 2.6 s for 100,000 characters, up to
// 19 ms for 2,048), so longer text with an @ is taken for a sign-in unread.
const SIGN_IN_MAX_LENGTH = 2048;
const EMAIL = /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/;
const EMAIL_AND_PASSWORD = /(?:^|[\s/])[^\s@:/]+@[^\s@:;,|/]+(?:\s*:\s*|[;,|])[^\s/]/;
// The whole text: "bob@example.com / secret", "bob@example.com -> secret".
const EMAIL_SIGN_PASSWORD = /^[^\s@:/]+@[^\s@:;,|/=]+(?:\s*[:;,|/=]\s*|\s+[^\w\s]{1,2}\s+)\S+$/;
const NAMED_PASSWORD = /(?:^|[\s&?;,])(?:pass|password|passwd|passphrase|pwd|pw|pin)\s*[:=]\s*\S/i;
const NAMED_USER = /^(?:user|username|login)\s*[:=]\s*\S+$/i;
const NAME_AND_VALUE = /^["(-]*([^\s:]+):(\S+)$/;
// The whole text: "bob: secret", "bob : secret". Not "error: foo" or "16 : 9".
const NAME_SPACE_VALUE = /^["(-]*([^\s:"(-][^\s:]*)(?:\s+:\s*|:\s+)([^\s:]\S*)$/;
// "10:30am", "16:9", "119:105", "1:1000"
const NUMBER_PAIR = /^\d{1,3}:\d[^\s@]*$/;
const VERSION = /^\d+(?:\.\d+)+$/;
const NOT_USER_NAMES = new Set([
  "after", "allinanchor", "allintext", "allintitle", "allinurl", "arxiv", "before", "cache", "contains",
  "define", "doi", "error", "ext", "author", "feed", "filetype", "from", "inanchor", "intext", "intitle",
  "inurl", "ip", "is", "isbn", "label", "lang", "language", "link", "loc", "location", "map", "movie",
  "related", "repo", "site", "source", "stocks", "subject", "title", "url", "weather",
]);

function isNameAndPassword(word) {
  const [, name, value] = NAME_AND_VALUE.exec(word) ?? [];
  return Boolean(name) && !NUMBER_PAIR.test(word) && !VERSION.test(value) &&
    !/^:\w/.test(value) && // std::vector
    !(name.length === 1 && value.startsWith("\\")) && // C:\Windows
    !NOT_USER_NAMES.has(name.toLowerCase()) && !NON_WEB_SCHEMES.has(name.toLowerCase());
}

// NFKC turns the full-width "：" and "＠" into the plain ones.
function plainSigns(text) {
  return String(text ?? "").normalize("NFKC").replace(/%40/g, "@").replace(/%3a/gi, ":").trim();
}

function isNameSpacePassword(text) {
  const plain = plainSigns(text);
  const [, name, value] = (plain.length <= SIGN_IN_MAX_LENGTH && NAME_SPACE_VALUE.exec(plain)) || [];
  return Boolean(name) && !/^https?:\/\//i.test(value) && !NUMBER_PAIR.test(`${name}:${value}`) &&
    !NOT_USER_NAMES.has(name.toLowerCase()) && !NON_WEB_SCHEMES.has(name.toLowerCase());
}

export function looksLikeSignIn(text) {
  return isNameSpacePassword(text) || holdsSignIn(text);
}

// All but the "bob: secret" shape, which is a sign-in only as the whole text:
// "Star Wars: Andor" ends in it too.
function holdsSignIn(text) {
  let value = plainSigns(text);
  if (value.length > SIGN_IN_MAX_LENGTH) {
    return value.includes("@") || NAMED_PASSWORD.test(value);
  }
  value = value.replace(SITE_OPERATOR, "$1").trim();
  if (
    NAMED_PASSWORD.test(value) || NAMED_USER.test(value) || EMAIL_AND_PASSWORD.test(value) ||
    EMAIL_SIGN_PASSWORD.test(value) ||
    SIGN_IN_ANYWHERE.test(value) || (value.includes("@") && SIGN_IN_WITH_SPACES.test(value))
  ) {
    return true;
  }
  // In short text a single name:value is enough. A scheme in front of a word
  // changes nothing, and a URL without a colon or an @ is not counted.
  const words = [];
  for (const word of value.split(/\s+/)) {
    const bare = word.replace(/^[a-z][a-z\d+.-]*:[\\/]+/i, "");
    if (bare === word || /[:@]/.test(bare)) {
      words.push(bare);
    }
  }
  if (words.length > 2) {
    return false;
  }
  return words.some(isNameAndPassword) || (words.length === 2 &&
    (EMAIL.test(words[0]) || (words[0].endsWith(":") && words[1].includes("@")) || /^:[^\s:]{3}/.test(words[1])));
}

// Optional scheme, sign-in, host, port and the rest, as typed. No spaces up to the
// end of the port; the host only has characters of a name.
const TYPED_ADDRESS =
  /^(?:(https?:[\\/]*)|\/\/)?(?:([^\s/?#\\]*)@)?(?!https?:)(\[[\da-f:.]+\]|[\p{L}\p{M}\p{N}\p{So}_-]+(?:\.[\p{L}\p{M}\p{N}\p{So}_-]+)*\.?)(:\d{0,5})?(?=[\\/?#]|$)(.*)$/iu;
// "ss@mail.example" in a path: the end of a password that held a slash.
const HOST_AFTER_AT = /[^/]@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?=[:/?#]|$)/i;

// Hosts that no user name is mistaken for: localhost, *.localhost, IP addresses.
const LOCAL_OR_IP = /^(?:(?:.+\.)?localhost\.?|\d{1,3}(?:\.\d{1,3}){3}|\[.*\])$/i;

// What the finder does with text that matches no panel or tab: open a URL,
// search, or neither. Only what has the shape of an address opens, because even
// a wrong host name sends what was typed to a DNS server. Text that starts with
// "something@host" never opens, with or without a scheme: the host may be the end
// of a password ("user:p@ss.word"). An @ after a slash is part of a path, so
// "first.last/secret@mail.example" opens. "user:12345", "first.last:12345" and
// "mail.example:8443" have the same shape, so a name with a port needs http:// in
// front. Still opened: "http://user:12345" and a lone word.
export function finderTarget(text) {
  const typed = String(text ?? "").trim();
  const refuseSignIn = { action: "refuse-sign-in" };
  if (NUMBER_PAIR.test(typed) && !looksLikeSignIn(typed)) {
    return { action: "search" };
  }
  // "CORP\bob:secret", with or without a scheme or a host. Not "C:\Windows".
  const domain = /^(?:https?:[\\/]*|\/\/)?[^\\/?#:]*\\/i.exec(typed)?.[0];
  if (domain && /[:@]/.test(typed.slice(domain.length))) {
    return refuseSignIn;
  }
  // "mail.example/login bob:secret". In a pasted query only with an @, because
  // "https://…/?q=is:open is:issue" is a query; "https://…/?next=/ bob:secret" opens.
  const space = typed.search(/\s/);
  const afterSpace = space > 0 ? typed.slice(space) : "";
  if ((afterSpace.includes("@") || !/^https?:[^\s?]*\?/i.test(typed)) && holdsSignIn(afterSpace)) {
    return refuseSignIn;
  }
  // "mail.example bob: secret", but not "Star Wars: Andor" or "https://…/wiki/Foo Talk: Main".
  const [, urlScheme, , urlHost, , urlRest] = TYPED_ADDRESS.exec(space > 0 ? typed.slice(0, space) : "") ?? [];
  if (urlHost && !(urlScheme && urlRest.length > 1) && (urlScheme || urlRest || /\../.test(urlHost) || LOCAL_OR_IP.test(urlHost)) &&
    isNameSpacePassword(afterSpace)) {
    return refuseSignIn;
  }
  const url = normalizeWebPanelUrl(typed);
  const [, scheme, signIn, host, port, rest] = TYPED_ADDRESS.exec(typed) ?? [];
  if (!url || !host || !/[\p{L}\p{N}[]/u.test(host)) {
    const isUserAtHost = TYPED_ADDRESS.exec(plainSigns(typed))?.[2] !== undefined;
    return isUserAtHost || looksLikeSignIn(typed) ? refuseSignIn : { action: "search" };
  }
  if (signIn !== undefined) {
    return refuseSignIn;
  }
  const isLocalOrIp = LOCAL_OR_IP.test(host);
  const hasDot = host.includes(".");
  if (port && HOST_AFTER_AT.test(rest) && !(scheme && (hasDot || isLocalOrIp))) {
    return refuseSignIn;
  }
  if (!scheme && !isLocalOrIp && (port || (!hasDot && /[:@]/.test(rest)))) {
    if (/^\d+$/.test(host) || /[^/]@/.test(rest)) {
      return refuseSignIn;
    }
    return { action: "refuse-address", hint: `${port === ":443" ? "https" : "http"}://${typed.replace(/^\/\//, "")}` };
  }
  return { action: "open", url };
}

export function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

// Whether this window must keep the locations it remembers out of prefs (what
// the user saves on purpose still goes there). PrivateBrowsingUtils is a
// global of browser.xhtml (browser.js and utilityOverlay.js define it; read in
// Firefox 162). If it is missing or throws the answer is yes: not remembering a
// location is the harmless mistake.
export function isPrivateWindow(chromeWindow) {
  try {
    const utils = chromeWindow.PrivateBrowsingUtils;
    return utils.isWindowPrivate(chromeWindow) !== false || utils.permanentPrivateBrowsing === true;
  } catch {
    return true;
  }
}

// The triggering principal for every page load the mod starts. It used to be
// the system principal; with it, the redirect-time CheckLoadURI is a
// pass-through, so a panel's server (or a MITM on an http: panel) answering
// 302 → file:/about:/chrome: was not stopped the way it is for a page's own
// navigation (audit 2026-10-02). The destination's own content principal keeps
// the load same-site, so SameSite=Strict cookies are still sent — a null
// principal would make it a cross-site navigation and open some sites logged
// out — and Firefox blocks those redirects. Anything but http(s) gets no
// principal at all, so a caller cannot load it.
export function loadPrincipalFor(url, chromeWindow = null) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const href = parsed.href;
  const privateBrowsing = chromeWindow?.PrivateBrowsingUtils?.isWindowPrivate?.(chromeWindow) === true;
  return Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI(href),
    privateBrowsing ? { privateBrowsingId: 1 } : {}
  );
}

export function prettyPanelName(rawTitle) {
  const stripped = String(rawTitle ?? "")
    .replace(/^\s*[([]\d{1,4}[)\]]\s*/, "")
    .trim();
  if (!stripped) {
    return null;
  }

  const parts = stripped
    .split(/\s+[-–—|·:]\s+/)
    .map(part => part.trim())
    .filter(Boolean);
  if (!parts.length) {
    return stripped;
  }

  const last = parts[parts.length - 1];
  // A long trailing segment is a headline, not a site name.
  return last.length <= 40 ? last : parts[0];
}

export function titleFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const TITLE_PREFIX_UNREAD_COUNT = /^\s*(?:\((\d{1,4})\)|\[(\d{1,4})\])(?:\s+|$)/;

export function parseWebPanelUnreadCount(title) {
  if (typeof title !== "string") {
    return null;
  }

  const match = TITLE_PREFIX_UNREAD_COUNT.exec(title);
  if (!match) {
    return null;
  }

  const count = Number.parseInt(match[1] ?? match[2], 10);
  return count > 0 ? count : null;
}

export function formatWebPanelUnreadCount(count) {
  if (!Number.isInteger(count) || count <= 0) {
    return "";
  }
  return count > 99 ? "99+" : String(count);
}

function sanitizeItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }

  const id = item.id ? String(item.id) : null;
  if (!id) {
    return null;
  }

  if (item.type === SEPARATOR_TYPE) {
    return { type: SEPARATOR_TYPE, id };
  }

  const url = normalizeWebPanelUrl(item.url);
  if (!url) {
    return null;
  }

  return {
    type: PANEL_TYPE,
    id,
    title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : titleFromUrl(url),
    // A name the user typed, kept apart from `title` so that re-deriving the
    // title from the URL can never silently discard it.
    name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : undefined,
    url,
  };
}

function readStringPref(name, fallback = "") {
  return Services.prefs.getStringPref(name, fallback);
}

function setStringPref(name, value) {
  Services.prefs.setStringPref(name, String(value));
}

export class WebPanelsStore {
  static prefs = PREFS;

  // Page-derived panel names, for this window's session only. A tab title is
  // page-controlled text ("Payroll Q4", an account address), so none of it is
  // written to prefs; a name that must survive a restart is the user's Name.
  #sessionTitles = new Map();

  // A private window's remembered locations, for the life of the window; null
  // in a normal window, which keeps them in prefs.
  #privateUrls = null;

  constructor({ privateWindow = true } = {}) {
    if (privateWindow) {
      this.#privateUrls = {};
    }
  }

  get enabled() {
    return Services.prefs.getBoolPref(PREFS.enabled, true);
  }

  set enabled(value) {
    Services.prefs.setBoolPref(PREFS.enabled, Boolean(value));
  }

  // Collapsed is not "disabled": the rail is out of sight and gives its strip
  // of window back, but every panel stays loaded and one hover at the window
  // edge brings it in. Disabling tears the runtime down.
  get collapsed() {
    return Services.prefs.getBoolPref(PREFS.collapsed, false);
  }

  set collapsed(value) {
    Services.prefs.setBoolPref(PREFS.collapsed, Boolean(value));
  }

  get width() {
    const value = Number.parseInt(readStringPref(PREFS.width, String(DEFAULT_PANEL_WIDTH)), 10);
    return Math.max(MIN_PANEL_WIDTH, Number.isFinite(value) ? value : DEFAULT_PANEL_WIDTH);
  }

  set width(value) {
    const width = Math.max(MIN_PANEL_WIDTH, Math.round(Number(value) || DEFAULT_PANEL_WIDTH));
    setStringPref(PREFS.width, String(width));
  }

  // "" means the accent falls back to its theme chain in the stylesheet.
  get resizerColor() {
    return normalizeResizerColor(readStringPref(PREFS.resizerColor, ""));
  }

  set resizerColor(value) {
    setStringPref(PREFS.resizerColor, normalizeResizerColor(value));
  }

  get shortcutModifier() {
    return normalizeShortcutModifier(
      readStringPref(PREFS.shortcutModifier, DEFAULT_SHORTCUT_MODIFIER)
    );
  }

  set shortcutModifier(value) {
    setStringPref(PREFS.shortcutModifier, normalizeShortcutModifier(value));
  }

  get navigationOrder() {
    return normalizeNavigationOrder(
      readStringPref(PREFS.navigationOrder, DEFAULT_NAVIGATION_ORDER)
    );
  }

  set navigationOrder(value) {
    setStringPref(PREFS.navigationOrder, normalizeNavigationOrder(value));
  }

  // Where each panel actually was, keyed by panel id. Deliberately a separate
  // pref from `items`: items is user configuration (order, titles, home urls),
  // and folding volatile navigation state into it would rewrite the whole rail
  // on every page change.
  //
  // The only two places that touch that pref, so a private window neither reads
  // nor writes it, whatever calls them.
  get lastUrls() {
    if (this.#privateUrls) {
      return this.#privateUrls;
    }
    try {
      const parsed = JSON.parse(readStringPref(PREFS.lastUrls, "{}"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  set lastUrls(value) {
    if (this.#privateUrls) {
      this.#privateUrls = value ?? {};
      return;
    }
    setStringPref(PREFS.lastUrls, JSON.stringify(value ?? {}));
  }

  // The URL a panel should open on: where it was last, falling back to its
  // configured home. A remembered URL on another origin is stale — the panel
  // was edited to a new site — and must never be reopened.
  resolveUrl(item) {
    const remembered = normalizeWebPanelUrl(this.lastUrls[item.id]);
    return remembered && sameOrigin(remembered, item.url) ? remembered : item.url;
  }

  // Checked against the panel list in prefs, not the caller's copy: another
  // window may have moved the panel to a new site since this one last
  // rendered, and its tab can still be navigating on the old one.
  rememberUrl(id, rawUrl) {
    const url = normalizeWebPanelUrl(rawUrl);
    if (!url || !id) {
      return;
    }
    // Unchanged first: this runs on every location change, iframes included,
    // and an entry that is already there was checked when it was written.
    const next = this.lastUrls;
    if (next[id] === url) {
      return;
    }
    const home = this.items.find(item => item.id === id && item.type === PANEL_TYPE)?.url;
    if (!home || !sameOrigin(url, home)) {
      return;
    }
    next[id] = url;
    this.lastUrls = next;
  }

  // Run at startup and when the panel list changes to a non-empty one. Drops entries for panels
  // that no longer exist or now point at another site (left by older versions,
  // or by a private window's edit or delete, which does not touch this pref),
  // and userinfo.
  scrubUrls(items) {
    const homes = new Map(items.filter(item => item.type === PANEL_TYPE).map(item => [item.id, item.url]));
    const stored = this.lastUrls;
    const next = {};
    for (const [id, raw] of Object.entries(stored)) {
      const url = normalizeWebPanelUrl(raw);
      const home = homes.get(id);
      if (url && home && sameOrigin(url, home)) {
        next[id] = url;
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(stored)) {
      this.lastUrls = next;
    }
  }

  forgetUrl(id) {
    const next = this.lastUrls;
    if (!(id in next)) {
      return;
    }
    delete next[id];
    this.lastUrls = next;
  }

  // Panels are titled by hostname ("mail.google.com"), which is not what anyone
  // searches for, so the finder also matches the site name taken from the
  // page title — kept in memory only. Older versions persisted it; that pref
  // is removed at startup.
  scrubTitles() {
    Services.prefs.clearUserPref(PREFS.lastTitles);
  }

  titleFor(id) {
    return this.#sessionTitles.get(id) ?? null;
  }

  rememberTitle(id, title) {
    const clean = prettyPanelName(title);
    if (id && clean) {
      this.#sessionTitles.set(id, clean);
    }
  }

  forgetTitle(id) {
    this.#sessionTitles.delete(id);
  }

  get items() {
    return this.loadItems();
  }

  set items(items) {
    const sanitized = Array.isArray(items) ? items.map(sanitizeItem).filter(Boolean) : [];
    setStringPref(PREFS.items, JSON.stringify(sanitized));
  }

  loadItems({ persistNormalized = false } = {}) {
    let parsed;
    try {
      parsed = JSON.parse(readStringPref(PREFS.items, "[]"));
    } catch {
      parsed = [];
    }

    if (!Array.isArray(parsed)) {
      parsed = [];
    }

    const sanitized = parsed.map(sanitizeItem).filter(Boolean);
    if (persistNormalized) {
      this.items = sanitized;
    }
    return sanitized;
  }

  createPanel(rawUrl, name = "") {
    const url = normalizeWebPanelUrl(rawUrl);
    if (!url) {
      return null;
    }
    return {
      type: PANEL_TYPE,
      id: generateId("panel"),
      title: titleFromUrl(url),
      name: name.trim() || undefined,
      url,
    };
  }

  createSeparator() {
    return {
      type: SEPARATOR_TYPE,
      id: generateId("separator"),
    };
  }

  insert(item, index = this.items.length) {
    const nextItems = this.items;
    const safeIndex = Math.max(0, Math.min(Number.isInteger(index) ? index : nextItems.length, nextItems.length));
    nextItems.splice(safeIndex, 0, item);
    this.items = nextItems;
    return nextItems;
  }

  updatePanel(id, rawUrl, name = null) {
    const url = normalizeWebPanelUrl(rawUrl);
    if (!url) {
      return null;
    }

    const nextItems = this.items;
    const index = nextItems.findIndex(item => item.id === id && item.type === PANEL_TYPE);
    if (index < 0) {
      return null;
    }

    // A new site makes the remembered location and page name stale.
    if (!sameOrigin(nextItems[index].url, url)) {
      this.forgetUrl(id);
      this.forgetTitle(id);
    }
    nextItems[index] = {
      ...nextItems[index],
      title: titleFromUrl(url),
      name: name === null ? nextItems[index].name : (name.trim() || undefined),
      url,
    };
    this.items = nextItems;
    return nextItems[index];
  }

  remove(id) {
    const nextItems = this.items.filter(item => item.id !== id);
    this.items = nextItems;
    return nextItems;
  }

  move(id, targetIndex) {
    const nextItems = this.items;
    const currentIndex = nextItems.findIndex(item => item.id === id);
    if (currentIndex < 0) {
      return nextItems;
    }

    const [item] = nextItems.splice(currentIndex, 1);
    const safeIndex = Math.max(0, Math.min(targetIndex, nextItems.length));
    nextItems.splice(safeIndex, 0, item);
    this.items = nextItems;
    return nextItems;
  }
}
