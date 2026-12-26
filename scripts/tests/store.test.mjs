import assert from "node:assert/strict";
import { test } from "node:test";

const {
  calculateWebPanelViewportGeometry,
  clampWebPanelWidth,
  formatWebPanelUnreadCount,
  isPrivateWindow,
  finderTarget,
  looksLikeSignIn,
  MIN_PANEL_WIDTH,
  normalizeResizerColor,
  normalizeWebPanelUrl,
  PANEL_CONTROL_LANE,
  PANEL_VIEWPORT_INSET,
  PANEL_VIEWPORT_MAX_WIDTH_RATIO,
  panelMaxWidthFromViewport,
  parseWebPanelUnreadCount,
  titleFromUrl,
  webPanelSideForSidebar,
} = await import("../web-panels-store.uc.mjs");

test("normalizeWebPanelUrl accepts only http and https URLs", () => {
  assert.equal(normalizeWebPanelUrl("example.com"), "https://example.com/");
  assert.equal(normalizeWebPanelUrl("http://example.com/a"), "http://example.com/a");
  assert.equal(normalizeWebPanelUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(normalizeWebPanelUrl("javascript:alert(1)"), null);
  assert.equal(normalizeWebPanelUrl("about:preferences"), null);
  assert.equal(normalizeWebPanelUrl(""), null);
});

// These are the results from before host:port and sign-ins were understood.
// Stored panel URLs go through the function too, so they must hold.
test("normalizeWebPanelUrl keeps the results it had for addresses with a scheme, bare hosts and non-URLs", () => {
  for (const [input, expected] of [
    ["example.com", "https://example.com/"],
    ["  example.com/a?b=c#d  ", "https://example.com/a?b=c#d"],
    ["localhost", "https://localhost/"],
    ["HTTPS://Example.com/A", "https://example.com/A"],
    ["http://localhost:8080/x", "http://localhost:8080/x"],
    ["https://example.com:8443/", "https://example.com:8443/"],
    ["https:example.com", "https://example.com/"],
    ["https://192.168.1.1:8080/x", "https://192.168.1.1:8080/x"],
    ["https://my_host:8443/", "https://my_host:8443/"],
    ["192.168.1.1", "https://192.168.1.1/"],
    ["my_host/a", "https://my_host/a"],
    ["[::1]:8080", "https://[::1]:8080/"],
    ["https://user:secret@mail.example/x", "https://mail.example/x"],
    ["bob@mail.example", "https://mail.example/"],
    ["//example.com/a", "https://example.com/a"],
    ["https://", null],
    ["two words", null],
    ["note: buy milk", null],
    ["error: foo", null],
    ["site:example.com", null],
    ["foo:bar", null],
    ["javascript:alert(1)", null],
    ["data:text/html,x", null],
    ["file:///etc/passwd", null],
    ["about:config", null],
    ["chrome://browser/content/browser.xhtml", null],
    ["mailto:bob@example.com", null],
    ["view-source:https://example.com/", null],
    ["moz-extension://abc/page.html", null],
    ["ftp://example.com/", null],
    ["ssh://git@example.com/x", null],
    ["   ", null],
    [null, null],
    [undefined, null],
  ]) {
    assert.equal(normalizeWebPanelUrl(input), expected, String(input));
  }
});

test("host:port is a URL, on http as in Firefox's address bar", () => {
  for (const [input, expected] of [
    ["localhost:8080/admin", "http://localhost:8080/admin"],
    ["localhost:3000", "http://localhost:3000/"],
    ["LocalHost:3000/A?b=c:d#e", "http://localhost:3000/A?b=c:d#e"],
    ["localhost:5173/@vite/client", "http://localhost:5173/@vite/client"],
    ["intranet:8443", "http://intranet:8443/"],
    ["nas.lan:5001?x=1", "http://nas.lan:5001/?x=1"],
    ["my-host.example.com:8443/a", "http://my-host.example.com:8443/a"],
    ["192.168.1.1:8080/x", "http://192.168.1.1:8080/x"],
    ["127.0.0.1:3000", "http://127.0.0.1:3000/"],
    ["my_host:8080", "http://my_host:8080/"],
    // 443 is the https port: plain http there never gets a page.
    ["192.168.1.1:443", "https://192.168.1.1/"],
    ["my_host:443/a", "https://my_host/a"],
    ["example.com:443/a", "https://example.com/a"],
    ["example.com:4430", "http://example.com:4430/"],
    ["localhost:8080/x:443", "http://localhost:8080/x:443"],
  ]) {
    assert.equal(normalizeWebPanelUrl(input), expected, input);
  }
});

test("what only resembles host:port is not a URL", () => {
  for (const input of [
    "foo:99999",
    "foo:123456",
    "foo:80abc",
    "ratio:16/9 screens",
    "localhost:8080 admin",
    "javascript:1",
    "JavaScript:1/alert(1)",
    "data:80/x",
    "file:1",
    "about:1",
    "chrome:1",
    "mailto:1",
    "tel:112",
  ]) {
    assert.equal(normalizeWebPanelUrl(input), null, input);
  }
});

test("user:password@host loses the sign-in and is then read as if only the rest was typed", () => {
  for (const [input, expected] of [
    ["user:secret@mail.example", "https://mail.example/"],
    ["user:secret@mail.example/in?a=b#c", "https://mail.example/in?a=b#c"],
    ["user:12345@mail.example", "https://mail.example/"],
    ["user:secret@router:8080/x", "http://router:8080/x"],
    ["user:secret@192.168.1.1:8080", "http://192.168.1.1:8080/"],
    ["bob@example.com:secret@mail.example", "https://mail.example/"],
    ["user:s:e@cr@mail.example", "https://mail.example/"],
    ["user:secret@javascript:1", null],
    ["javascript:secret@mail.example", null],
    ["mailto:bob@mail.example", null],
    ["user:pa ss@mail.example", null],
    ["user:pa/ss@mail.example", null],
    ["user:1\\ss@mail.example", null],
    ["CORP\\bob:secret@mail.example", null],
    ["https://CORP\\bob:secret@mail.example", null],
  ]) {
    assert.equal(normalizeWebPanelUrl(input), expected, input);
  }
});

test("looksLikeSignIn tells these sign-ins from this prose", () => {
  for (const text of [
    "user:secret@mail.example",
    "user:secret@bad host",
    "user:pa ss@mail.example",
    "user:pa/ss@mail.example/x",
    "ssh root:secret@box",
    "my login: root:secret@box now",
    "ftp://user:secret@host/x",
    "ftp://user:pa ss@host/x",
    "redis://:secret@host",
    "https://user:secret@bad host/",
    "view-source:https://user:secret@host",
    "javascript:secret@host",
    "ftp://bob@example.com:secret@ftp.host/",
    "imaps://bob@example.com:secret@mail.host",
    "bob@example.com:secret@bad host",
    "bob@example.com:secret@host:99999",
    "bob@example.com:pa ss@bad.host",
    "CORP\\bob:secret@bad host",
    "site:example.com user:secret@host",
    "site:example.com/user:secret@host",
    "site:secret@host",
    "user:secret",
    "bob@example.com:secret",
    "bob@example.com secret",
    "login bob@example.com:secret please now",
    "user:secret@",
    "user:@mail.example",
    "user: secret@mail.example",
    "user:secret%40mail.example",
    "user%3Asecret",
    "user\uFF1Asecret",
    "user:secret\uFF20mail.example",
    "ssh root:secret",
    "https://mail.example user:secret",
    "the password: secret for mail",
    "pwd=secret",
    "bob@example.com: secret",
    "user: secret",
    "bob: secret",
  ]) {
    assert.equal(looksLikeSignIn(text), true, text);
  }
  for (const text of [
    "note: buy milk",
    "error: foo",
    "note: mail bob@example.com",
    "site:example.com cats",
    "javascript:alert(1)",
    "from:@bob",
    "define:word",
    "10:30",
    "ratio 16:9",
    "docker compose node:20",
    "password manager",
    "see http://example.com/@bob",
    "site:medium.com/@bob",
    "site:github.com foo@bar.com",
    "cats -site:example.com @bob",
    "bob@example.com",
    "",
    null,
  ]) {
    assert.equal(looksLikeSignIn(text), false, String(text));
  }
});

test("a saved URL with a backslash and an @ in its query is kept", () => {
  const url = "https://mail.example/?q=a\\b@c";
  assert.equal(normalizeWebPanelUrl(url), url);
});

test("the finder opens addresses, searches words and does neither with a possible sign-in", () => {
  const opens = [
    ["localhost:8080", "http://localhost:8080/"],
    ["localhost:8080/Admin?Id=Ab", "http://localhost:8080/Admin?Id=Ab"],
    ["app.localhost:3000/@vite/client", "http://app.localhost:3000/@vite/client"],
    ["192.168.1.5:3000", "http://192.168.1.5:3000/"],
    ["[::1]:8080", "https://[::1]:8080/"],
    ["m\u00FCnchen.example", "https://xn--mnchen-3ya.example/"],
    ["localhost:5173/npm/vue@3.4/x.js", "http://localhost:5173/npm/vue@3.4/x.js"],
    ["http://nas:8080", "http://nas:8080/"],
    ["http://mail.example:8443/a", "http://mail.example:8443/a"],
    ["http://first.last:12345", "http://first.last:12345/"],
    ["http://localhost:8080/to/ada@box.example", "http://localhost:8080/to/ada@box.example"],
    ["https://box.example/wiki/Foo Talk: Main", "https://box.example/wiki/Foo%20Talk:%20Main"],
    ["http://nas:5173/@vite/client", "http://nas:5173/@vite/client"],
    ["http://nas:5173/npm/vue@3.4/x.js", "http://nas:5173/npm/vue@3.4/x.js"],
    ["https://mail.example:8443/to/ada@box.example", "https://mail.example:8443/to/ada@box.example"],
    ["nas/photos", "https://nas/photos"],
    ["mail.example/@bob", "https://mail.example/@bob"],
    ["mail.example/a b", "https://mail.example/a%20b"],
    ["https://box.example/issues?q=is:open is:issue", "https://box.example/issues?q=is:open%20is:issue"],
    ["https:/mail.example/x?token=abc", "https://mail.example/x?token=abc"],
    ["//mail.example/x?token=abc", "https://mail.example/x?token=abc"],
    ["https://mail.example\\x", "https://mail.example/x"],
    ["https://mail.example:/x", "https://mail.example/x"],
    ["http:nas:8080", "http://nas:8080/"],
  ];
  for (const [text, url] of opens) {
    assert.deepEqual(finderTarget(text), { action: "open", url }, text);
  }
  for (const [text, hint] of [
    ["user:12345", "http://user:12345"],
    ["nas:8080/x", "http://nas:8080/x"],
    ["nas:443", "https://nas:443"],
    ["nas/wiki/Talk:Main", "http://nas/wiki/Talk:Main"],
    ["first.last:12345", "http://first.last:12345"],
    ["mail.example:8443/a", "http://mail.example:8443/a"],
    ["//mail.example:8443/a", "http://mail.example:8443/a"],
    ["mail.example:443/a", "https://mail.example:443/a"],
    ["my_host.lan:3000", "http://my_host.lan:3000"],
    ["localhost.example:12345", "http://localhost.example:12345"],
    ["mylocalhost:12345", "http://mylocalhost:12345"],
  ]) {
    assert.deepEqual(finderTarget(text), { action: "refuse-address", hint }, text);
    assert.equal(finderTarget(hint).action, "open", hint);
  }
  for (const text of [
    "user:secret",
    "https://user:secret",
    "https://bob@example.com:secret",
    "http://user:12345678",
    "https://user\uFF1A12345",
    "https://user%3Asecret",
    "ftp://user:secret",
    "ssh://root@host:secret",
    "user:P@ssw0rd",
    "bob@example.com:P@ssw0rd",
    "https://user:P@ssw0rd",
    "bob@example.com:12345",
    "bob@corp:12345",
    "bob@example.com;secret",
    "bob@example.com,secret",
    "bob@example.com|secret",
    "bob@example.com : secret",
    "bob@example.com / secret",
    "bob@example.com | secret",
    "bob@example.com - secret",
    "bob@example.com -> secret",
    "bob@example.com = secret",
    "bob@example.com=secret",
    "bob@example.com/secret",
    "123:4567%40mail.example",
    "1234:5678",
    "pw=secret",
    "user=bob&password=secret",
    "CORP\\bob:secret",
    "CORP\\bob@example.com",
    "CORP\\bob secret@mail.example",
    "CORP\\bob:secret@mail.example",
    "https://CORP\\bob:secret",
    "https://CORP\\bob:12345",
    "CORP/bob:secret@mail.example",
    "user:pa@ss/word@mail.example",
    "https://user:pa@ss/word@mail.example",
    "https://user:12/word@mail.example",
    "first.last:12/word@mail.example",
    "user:secret@mail.example/@bob",
    "mail.example/login user:secret",
    "https://mail.example/ bob@example.com:secret",
    "https://mail.example bob@example.com secret",
    "https://mail.example/login?next=/ bob@example.com secret",
    "https://mail.example/login? bob@example.com:secret",
    "https://mail.example/login?a=b user:secret@box.example",
    "//bob@example.com:12345",
    "user:pass@word.end",
    "https://user:pass@word.end",
    "user:pass@word.end/x",
    "user:p@ss:1234",
    "user:secret@mail.example",
    "https://user:secret@mail.example/",
    "user:secret@nas:8080",
    "user:secret@localhost:8080",
    "user:secret@192.168.1.5",
    "p@ss.word",
    "bob@example.com",
    "https://bob@mail.example:8443/",
    "bob: password",
    "bob : password",
    "bob :pw",
    "first.last: 12345",
    "mail.example bob: password",
    "https://mail.example bob: password",
    "mail.example/login bob: password",
    "(bob: password",
    "localhost:8080 bob: password",
    "mail.example:8443 bob: password",
    "https://nas bob: password",
    "https://mail.example/ bob: password",
    "https://@mail.example",
    "@mail.example",
    "p\uFF20ss.word",
    "p%40ss.word",
    "bob\uFF1A password",
  ]) {
    assert.deepEqual(finderTarget(text), { action: "refuse-sign-in" }, text);
  }
  for (const text of [
    "who is ada", "note: buy milk", "Error: foo", "\"intitle: foo\"", "note: https://box.example/a", "define: word", "allintext: foo", "language:python",
    "Star Wars: Andor", "javascript TypeError: undefined", "St. Elmo: Fire", "site:mail.example TypeError: foo", "about: config",
    "site: mail.example", "16 : 9", "16:9", "10:30:15", "10:30am", "1:1000", "std::vector", "C++ std::move",
    "python:3.12", "isbn:9780131103627", "C:\\Windows", "about:config", "\u{1F642}",
    "https://mail.example%2ecom", "", null,
  ]) {
    assert.deepEqual(finderTarget(text), { action: "search" }, String(text));
  }
});

test("deciding what to do with a long text takes no noticeable time", () => {
  for (const part of ["a:", "a@", "a@b:", "a.", "\\", "password ", "a ", "https://", "\u00E9", "\\/", "-", "\"", "("]) {
    for (const length of [2_000, 100_000]) {
      const text = `https:${part.repeat(length / part.length)}`;
      const start = performance.now();
      finderTarget(text);
      finderTarget(text.slice("https:".length));
      finderTarget(`${text}@`);
      assert.ok(performance.now() - start < 500, `${part} x ${length}`);
    }
  }
});

test("a very long text with an @ counts as a sign-in without being examined", () => {
  const prose = "word ".repeat(1000);
  assert.equal(looksLikeSignIn(`${prose}@`), true);
  assert.equal(looksLikeSignIn(prose), false, "no @, no sign-in, whatever the length");
});

test("a window is private unless Firefox says plainly that it is not", () => {
  const windowWith = (isWindowPrivate, permanentPrivateBrowsing = false) => ({
    PrivateBrowsingUtils: { isWindowPrivate, permanentPrivateBrowsing },
  });
  assert.equal(isPrivateWindow(windowWith(() => false)), false);
  assert.equal(isPrivateWindow(windowWith(() => true)), true);
  assert.equal(isPrivateWindow(windowWith(() => false, true)), true, "permanent private browsing");
  assert.equal(isPrivateWindow(windowWith(() => undefined)), true);
  assert.equal(isPrivateWindow(windowWith(() => { throw new Error("gone"); })), true);
  assert.equal(isPrivateWindow({}), true, "no PrivateBrowsingUtils");
  assert.equal(isPrivateWindow(null), true);
});

test("titleFromUrl derives a readable hostname", () => {
  assert.equal(titleFromUrl("https://www.calendar.google.com/calendar/u/0/r"), "calendar.google.com");
  assert.equal(titleFromUrl("not a url"), "not a url");
});

test("unread helpers parse and format title-prefixed counts", () => {
  assert.equal(parseWebPanelUnreadCount("(3) Inbox"), 3);
  assert.equal(parseWebPanelUnreadCount("[12] Chat"), 12);
  assert.equal(parseWebPanelUnreadCount("Inbox (3)"), null);
  assert.equal(formatWebPanelUnreadCount(0), "");
  assert.equal(formatWebPanelUnreadCount(12), "12");
  assert.equal(formatWebPanelUnreadCount(120), "99+");
});

// --------------------------------------------------------------------------
// Panel geometry. The bug these pin: the maximum width used to come from
// window.innerWidth, so Zen's left sidebar was never subtracted and the panel
// could grow over it — one profile had the width stored at 2009px.
// --------------------------------------------------------------------------

const WINDOW = { top: 0, left: 0, width: 1920, height: 1080 };

test("viewport geometry measures the page area, not the whole window", () => {
  // Zen's sidebar takes the first 320px, so only 1600 are the page's.
  const rect = { top: 40, left: 320, width: 1600, height: 1000 };
  const geometry = calculateWebPanelViewportGeometry(rect, WINDOW);

  assert.equal(
    geometry.maxWidth,
    Math.floor(1600 * PANEL_VIEWPORT_MAX_WIDTH_RATIO) - PANEL_CONTROL_LANE
  );
  assert.ok(geometry.maxWidth < WINDOW.width, "must not span the whole window");
  assert.equal(geometry.top, 40 + PANEL_VIEWPORT_INSET);
  assert.equal(geometry.height, 1000 - PANEL_VIEWPORT_INSET * 2);
});

test("viewport geometry clips the rect to the window it sits in", () => {
  // A rect reaching past the window edge must not widen the maximum.
  const rect = { top: 0, left: 1000, width: 4000, height: 1080 };
  const geometry = calculateWebPanelViewportGeometry(rect, WINDOW);

  assert.equal(
    geometry.maxWidth,
    Math.floor(920 * PANEL_VIEWPORT_MAX_WIDTH_RATIO) - PANEL_CONTROL_LANE
  );
});

test("viewport geometry falls back to the window when the rect is unusable", () => {
  const expected = Math.floor(WINDOW.width * PANEL_VIEWPORT_MAX_WIDTH_RATIO) - PANEL_CONTROL_LANE;

  assert.equal(calculateWebPanelViewportGeometry(null, WINDOW).maxWidth, expected);
  assert.equal(calculateWebPanelViewportGeometry({}, WINDOW).maxWidth, expected);
  assert.equal(
    calculateWebPanelViewportGeometry({ width: Number.NaN, height: 0 }, WINDOW).maxWidth,
    expected
  );
});

test("viewport geometry never returns a negative or zero maximum", () => {
  const geometry = calculateWebPanelViewportGeometry(
    { top: 0, left: 0, width: 0, height: 0 },
    { top: 0, left: 0, width: 0, height: 0 }
  );

  assert.ok(geometry.maxWidth >= 1);
  assert.ok(geometry.height >= 0);
});

test("viewport geometry reserves the floating navigation lane before clamping the panel", () => {
  const narrowPage = { top: 0, left: 320, width: 400, height: 900 };

  assert.equal(
    panelMaxWidthFromViewport(narrowPage, { top: 0, left: 0, width: 720, height: 900 }),
    Math.floor(400 * PANEL_VIEWPORT_MAX_WIDTH_RATIO) - PANEL_CONTROL_LANE
  );
});

test("viewport geometry reserves the full Glance-size control lane", () => {
  const rect = { top: 40, left: 320, width: 1600, height: 1000 };

  assert.equal(
    calculateWebPanelViewportGeometry(rect, WINDOW).maxWidth,
    1474,
    "a 34px control, 8px resize target, and 4px gap stay clear of Zen's sidebar"
  );
});

test("clampWebPanelWidth keeps a width inside the measured maximum", () => {
  assert.equal(clampWebPanelWidth(600, 1520), 600);
  assert.equal(clampWebPanelWidth(2009, 1520), 1520, "the 2009px regression");
  assert.equal(clampWebPanelWidth(100, 1520), MIN_PANEL_WIDTH);
});

test("clampWebPanelWidth lets the maximum win over the minimum", () => {
  // A window narrower than MIN_PANEL_WIDTH: overflowing is worse than narrow.
  assert.equal(clampWebPanelWidth(400, 200), 200);
  assert.equal(clampWebPanelWidth(50, 200), 200);
});

test("clampWebPanelWidth survives nonsense input", () => {
  assert.equal(clampWebPanelWidth(Number.NaN, 1520), MIN_PANEL_WIDTH);
  assert.equal(clampWebPanelWidth(undefined, 1520), MIN_PANEL_WIDTH);
  assert.equal(clampWebPanelWidth(600, 0), 1);
  assert.equal(clampWebPanelWidth(600, Number.NaN), 1);
  assert.equal(clampWebPanelWidth(600.6, 1520), 601, "rounds rather than truncating");
});

// --------------------------------------------------------------------------
// Trusting a bad measurement is worse than not clamping. Both regressions
// these pin were shipped: measuring an element that was not laid out fell back
// to the whole window and put the panel over Zen's sidebar, and a maximum
// under the minimum pinned every clamp to one value and froze the resizer.
// --------------------------------------------------------------------------

test("a rect that was never laid out yields no maximum, not the whole window", () => {
  assert.equal(panelMaxWidthFromViewport(null, WINDOW), null);
  assert.equal(panelMaxWidthFromViewport({}, WINDOW), null);
  assert.equal(
    panelMaxWidthFromViewport({ top: 0, left: 0, width: 0, height: 0 }, WINDOW),
    null
  );
});

test("a maximum below the minimum panel width is rejected as a bad measurement", () => {
  // 100px of usable width is never a real window — it is the wrong element.
  assert.equal(
    panelMaxWidthFromViewport({ top: 0, left: 0, width: 100, height: 900 }, WINDOW),
    null
  );
});

test("a rejected measurement cannot freeze the resizer", () => {
  // The symptom: with a maximum under the minimum, clamp returns the same
  // value for every input, so dragging the edge changes nothing.
  const frozen = [400, 600, 900].map(w => clampWebPanelWidth(w, 100));
  assert.deepEqual(frozen, [100, 100, 100], "this is what must never be reached");

  // Rejecting the measurement is what keeps the caller off that path.
  assert.equal(
    panelMaxWidthFromViewport({ top: 0, left: 0, width: 100, height: 900 }, WINDOW),
    null
  );
});

test("a good measurement still yields a maximum", () => {
  const rect = { top: 40, left: 0, width: 1600, height: 1000 };

  assert.equal(
    panelMaxWidthFromViewport(rect, WINDOW),
    Math.floor(1600 * PANEL_VIEWPORT_MAX_WIDTH_RATIO) - PANEL_CONTROL_LANE
  );
});

// --------------------------------------------------------------------------
// The resize handle colour is the only setting that becomes CSS, so it is
// validated rather than trusted. Anything rejected becomes "", which is also
// the default and the way back: empty lets the stylesheet's theme chain win.
// --------------------------------------------------------------------------

test("resizer colour accepts the notations a person would actually type", () => {
  for (const value of [
    "#abc",
    "#abcd",
    "#3b82f6",
    "#3b82f680",
    "rebeccapurple",
    "AccentColor",
    "rgb(59 130 246)",
    "rgba(59, 130, 246, 0.5)",
    "hsl(217 91% 60%)",
    "oklch(0.7 0.2 250)",
  ]) {
    assert.equal(normalizeResizerColor(value), value, value);
  }
});

test("resizer colour trims, and treats blank as the default", () => {
  assert.equal(normalizeResizerColor("  #3b82f6  "), "#3b82f6");
  assert.equal(normalizeResizerColor(""), "");
  assert.equal(normalizeResizerColor("   "), "");
  assert.equal(normalizeResizerColor(null), "");
  assert.equal(normalizeResizerColor(undefined), "");
});

test("resizer colour refuses anything that could escape the declaration", () => {
  for (const value of [
    "red; background: url(http://example.com/x)",
    "red}",
    "}",
    "url(http://example.com/x)",
    "var(--something-else)",
    "#12345",
    "#gggggg",
    "expression(alert(1))",
    "rgb(0,0,0);--x:y",
    'rgb(0,0,0)"',
  ]) {
    assert.equal(normalizeResizerColor(value), "", value);
  }
});

test("a rejected colour is indistinguishable from unset, so the theme wins", () => {
  // Both paths end at "", which is what makes the reset a real reset: the
  // caller removes the custom property and the stylesheet chain takes over.
  assert.equal(normalizeResizerColor("nonsense{}"), normalizeResizerColor(""));
});

// --------------------------------------------------------------------------
// The rail takes the side Zen's sidebar is NOT on. The inversion reads
// backwards at a glance, which is exactly why it is pinned.
// --------------------------------------------------------------------------

test("the rail sits opposite Zen's sidebar", () => {
  assert.equal(webPanelSideForSidebar("true"), "left", "sidebar right, rail left");
  assert.equal(webPanelSideForSidebar("false"), "right", "sidebar left, rail right");
});

test("no sidebar attribute means Zen's default, so the rail goes right", () => {
  assert.equal(webPanelSideForSidebar(null), "right");
  assert.equal(webPanelSideForSidebar(undefined), "right");
  assert.equal(webPanelSideForSidebar(""), "right");
});

test("only the exact attribute value flips the rail", () => {
  // Zen writes the string "true"; anything else is not a sidebar on the right.
  for (const value of ["TRUE", "1", "yes", "right", true]) {
    assert.equal(webPanelSideForSidebar(value), value === true ? "left" : "right", String(value));
  }
});
