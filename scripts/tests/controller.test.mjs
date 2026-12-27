import assert from "node:assert/strict";
import { test } from "node:test";
import { createChromeWindow } from "./helpers/chrome-window.mjs";

const PREFS = {
  enabled: "sine.web-panels.enabled",
  collapsed: "sine.web-panels.collapsed",
  width: "sine.web-panels.width",
  items: "sine.web-panels.items",
  navigationOrder: "sine.web-panels.navigation-order",
};

// The controller reads globalThis.Services at import time, and createChromeWindow
// installs it, so the harness has to exist before the module is pulled in.
createChromeWindow();
const { SineWebPanels } = await import("../web-panels.uc.mjs");

// A real KeyboardEvent always carries every modifier as a boolean, and
// shortcutMatches compares them strictly — so a partial event does not just
// fail to match, it fails for the wrong reason.
function keydown(code, modifiers = {}) {
  return {
    code,
    key: "",
    repeat: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...modifiers,
  };
}

function mount(options = {}) {
  const harness = createChromeWindow({
    prefs: { [PREFS.enabled]: true, ...options.prefs },
    sharedPrefs: options.sharedPrefs,
    viewportWidth: options.viewportWidth,
    privateWindow: options.privateWindow,
  });
  options.prepare?.(harness.window);
  const controller = new SineWebPanels(harness.window);
  controller.init();

  return {
    ...harness,
    controller,
    el: id => harness.document.getElementById(`sine-web-panels-${id}`),
    root: () => harness.document.getElementById("sine-web-panels-root"),
  };
}

test("mounting builds the rail and reserves a strip of window for it", () => {
  const app = mount();

  assert.ok(app.el("rail"), "the rail exists");
  assert.ok(app.el("toggle"), "with the collapse toggle on it");
  assert.equal(app.root().getAttribute("side"), "right");
  assert.equal(app.browser.getAttribute("sine-web-panels-side"), "right");
  assert.ok(
    app.browser.style.getPropertyValue("--sine-web-panels-reserved-inline-size"),
    "the content is inset by the rail's width"
  );
  assert.ok(app.appContent.style.has("margin-inline-end"), "on the rail's side");

  app.controller.destroy();
  assert.equal(app.root(), null, "and unloading leaves nothing behind");
});

test("the rail keeps its fixed separator directly after the collapse toggle", () => {
  const app = mount();
  const rail = app.el("rail");
  const separator = app.el("rail-separator");

  assert.equal(rail.children[0], app.el("toggle"), "the collapse control stays first");
  assert.equal(separator.getAttribute("role"), "separator");
  assert.equal(rail.children[1], separator, "the separator cannot move into a panel's saved order");
  assert.equal(separator.dataset.itemId, undefined, "it is not a saved or draggable rail item");
});

test("a width stored from a wider window is clamped on the way in", () => {
  // The regression: mount used to apply the stored width raw, so it overflowed
  // until the first resize event happened to move it.
  const app = mount({ prefs: { [PREFS.width]: "2009" }, viewportWidth: 1200 });

  const applied = Number.parseInt(
    app.document.documentElement.style.getPropertyValue("--sine-web-panels-width"),
    10
  );

  assert.ok(applied < 2009, "clamped");
  assert.ok(applied <= 1200, "to the page, not the window");
  assert.equal(
    app.prefs.getStringPref(PREFS.width),
    "2009",
    "but the stored width is left alone — clamping is for display only"
  );
});

test("collapsing hands the reserved strip back and puts the hover edge up", () => {
  const app = mount();
  assert.equal(app.el("edge").hidden, true, "no edge while the rail is docked");

  app.el("toggle").dispatch("click");

  assert.ok(app.root().hasAttribute("collapsed"));
  assert.equal(app.el("edge").hidden, false, "the edge is now the way back");
  assert.equal(
    app.browser.getAttribute("sine-web-panels-side"),
    null,
    "the reserved strip is released"
  );
  assert.equal(app.appContent.style.has("margin-inline-end"), false);

  app.el("toggle").dispatch("click");

  assert.equal(app.root().hasAttribute("collapsed"), false);
  assert.ok(app.browser.style.getPropertyValue("--sine-web-panels-reserved-inline-size"));
});

test("a collapsed rail still says which side panels open on", () => {
  // The regression: collapsing dropped the attribute the panel, its buttons,
  // the resizer and the finder are anchored by, so a panel opened from the
  // peeked rail had no side at all.
  const app = mount();
  const documentRoot = app.document.documentElement;
  assert.equal(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"), false);

  app.el("toggle").dispatch("click");
  assert.equal(documentRoot.getAttribute("sine-web-panels-side"), "right");
  assert.ok(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"), "the panel makes room itself");

  app.setRootAttribute("zen-right-side", "true");
  assert.equal(documentRoot.getAttribute("sine-web-panels-side"), "left", "it follows a side switch");
  assert.equal(app.appContent.style.has("margin-inline-start"), false, "and still reserves nothing");

  app.setRootAttribute("inDOMFullscreen", "true");
  assert.equal(documentRoot.getAttribute("sine-web-panels-side"), null, "fullscreen releases all of it");
  assert.equal(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"), false);
  app.setRootAttribute("inDOMFullscreen", null);
  assert.equal(documentRoot.getAttribute("sine-web-panels-side"), "left");
  assert.ok(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"));

  app.el("toggle").dispatch("click");
  assert.equal(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"), false);
  assert.ok(app.appContent.style.has("margin-inline-start"), "docked, the margin does the work again");

  app.el("toggle").dispatch("click");
  app.controller.destroy();
  assert.equal(documentRoot.getAttribute("sine-web-panels-side"), null, "unloading leaves nothing behind");
  assert.equal(documentRoot.hasAttribute("sine-web-panels-rail-collapsed"), false);
});

const displayWidth = app =>
  Number.parseInt(app.document.documentElement.style.getPropertyValue("--sine-web-panels-width"), 10);

const pageRect = (width, left = 0) => ({ top: 0, left, width, height: 900 });

// A panel open with a saved width no page allows, so it shows the maximum.
function mountWithWidePanel(viewportWidth = 1600) {
  const app = mount({
    prefs: {
      [PREFS.width]: "5000",
      [PREFS.items]: JSON.stringify([{ type: "panel", id: "panel-1", url: "https://mail.example/" }]),
    },
    viewportWidth,
  });
  app.addTab({ url: "https://plane.example/", select: true });
  const toggle = () => app.root().querySelector('[data-item-id="panel-1"]').dispatch("click");
  toggle();
  app.layout();
  assert.equal(app.root().getAttribute("open"), "true");
  return { app, toggle };
}

for (const side of ["right", "left"]) {
  test(`a wide panel gets the same maximum beside a ${side} rail, collapsed or docked`, () => {
    // Collapsed, the content container is wider by the rail's strip, but the
    // panel starts past that strip. Off by it, the controls cover Zen's sidebar.
    const { app, toggle } = mountWithWidePanel();
    if (side === "left") app.setRootAttribute("zen-right-side", "true");
    const strip = Number.parseInt(app.browser.style.getPropertyValue("--sine-web-panels-reserved-inline-size"), 10);
    assert.ok(strip > 0);
    // The fake lays nothing out: play the margin's effect on the container.
    app.appContent.rect = pageRect(1600 - strip, side === "left" ? strip : 0);
    app.layout();
    const docked = displayWidth(app);

    app.appContent.rect = pageRect(1600);
    app.el("toggle").dispatch("click"); // Closes the panel.
    toggle();
    assert.equal(displayWidth(app), docked, "from the moment it opens");
    app.layout();
    assert.equal(displayWidth(app), docked);

    // Expanding leaves the panel open and gives the strip back to the margin.
    app.el("toggle").dispatch("click");
    app.appContent.rect = pageRect(1600 - strip, side === "left" ? strip : 0);
    app.layout();
    assert.equal(displayWidth(app), docked);
  });
}

test("an open panel follows the page's settled size, with no resize event to announce it", () => {
  // Zen lays its sidebar out over several frames (compact mode, fullscreen), so
  // the last word is the page's own size, not any event.
  const { app } = mountWithWidePanel();
  const before = displayWidth(app);

  app.appContent.rect = pageRect(1200, 400);
  app.layout();
  const narrow = displayWidth(app);
  assert.ok(narrow < before);
  app.appContent.rect = pageRect(1600);
  app.layout();
  assert.equal(displayWidth(app), before);
});

test("the panel's width follows the size the observer reports last, not one the page had in between", () => {
  const { app } = mountWithWidePanel();
  const before = displayWidth(app);

  // The page is the same in both frames, so its size alone reports nothing.
  app.appContent.rect = pageRect(1560);
  app.document.dispatch("resize");
  app.appContent.rect = pageRect(1600);
  assert.equal(app.layout(), 1, "a resize asks for a measurement at the next frame");
  assert.equal(displayWidth(app), before);

  // Fullscreen closes the panel and opens it again as it ends.
  app.setRootAttribute("inDOMFullscreen", "true");
  app.appContent.rect = pageRect(1560);
  app.document.dispatch("resize");
  app.setRootAttribute("inDOMFullscreen", null);
  app.document.dispatch("resize");
  app.appContent.rect = pageRect(1600);
  app.layout();
  assert.equal(displayWidth(app), before);
});

test("a video fullscreened inside the panel leaves the panel's width as it was", () => {
  const { app } = mountWithWidePanel(1200);
  const before = displayWidth(app);

  app.document.fullscreenElement = app.window.gBrowser.selectedTab.linkedBrowser;
  app.setRootAttribute("inDOMFullscreen", "true");
  app.window.innerWidth = 1600;
  app.appContent.rect = pageRect(1600);
  app.document.dispatch("resize");
  app.layout();
  assert.equal(app.root().getAttribute("open"), "true", "the panel stays, over the whole window");
  assert.equal(displayWidth(app), before, "whose size is not the page's");

  app.document.fullscreenElement = null;
  app.setRootAttribute("inDOMFullscreen", null);
  assert.equal(displayWidth(app), before, "right even before the next frame");
  assert.equal(app.layout(), 1, "and measured again there, whatever size it has");
});

test("the page is watched only while a panel is open, and only acted on when it changes", () => {
  const { app, toggle } = mountWithWidePanel();
  assert.equal(app.layout(), 0, "the panel's own width does not come back as a report");

  toggle();
  app.advance(90);
  const closed = displayWidth(app);
  app.appContent.rect = pageRect(1200);
  assert.equal(app.layout(), 0, "closed: nothing is watched");
  assert.equal(displayWidth(app), closed);

  toggle();
  assert.ok(displayWidth(app) < closed, "opening measures the page as it is now");
  assert.equal(app.layout(), 1);
  app.controller.destroy();
  app.appContent.rect = pageRect(1000);
  assert.equal(app.layout(), 0, "nor after unloading");
});

test("a page that changes size does not take the edge from a drag in progress", () => {
  const { app } = mountWithWidePanel();
  const shown = displayWidth(app);
  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.rect = { top: 0, left: 1580 - shown, width: shown, height: 900 };
  browser.closest(".browserContainer").rect = browser.rect;
  const send = (type, dx) =>
    app.document.dispatch(type, { button: 0, clientX: browser.rect.left - 4 + dx, clientY: 300 });

  send("pointerdown", 0);
  send("pointermove", 500);
  assert.equal(displayWidth(app), shown - 500);
  app.appContent.rect = pageRect(1500);
  app.layout();
  assert.equal(displayWidth(app), shown - 500);
  send("pointerup", 500);
  assert.equal(app.prefs.getStringPref(PREFS.width), String(shown - 500));
});

test("re-enabling the mod brings the saved width back, clamped", () => {
  // Disabling takes the property off the document root; without it the panel
  // opens at the stylesheet's default.
  const { app, toggle } = mountWithWidePanel(1200);
  const before = displayWidth(app);
  assert.ok(before > 420 && before < 1200);

  app.prefs.setBoolPref(PREFS.enabled, false);
  assert.ok(Number.isNaN(displayWidth(app)), "disabled, nothing is left on the document root");
  app.prefs.setBoolPref(PREFS.enabled, true);
  toggle();
  assert.equal(displayWidth(app), before, "from the moment it opens");
});

test("collapsing is remembered for the next window, not broadcast to this one", () => {
  const app = mount();

  app.el("toggle").dispatch("click");
  assert.equal(app.prefs.getBoolPref(PREFS.collapsed), true, "written for next time");

  // What another window's toggle looks like from in here: the pref moves under
  // us. This window must not follow it.
  app.prefs.setBoolPref(PREFS.collapsed, false);
  assert.ok(app.root().hasAttribute("collapsed"), "still collapsed");
});

test("a new window opens the way the rail was last left", () => {
  const app = mount({ prefs: { [PREFS.collapsed]: true } });

  assert.ok(app.root().hasAttribute("collapsed"));
  assert.equal(app.el("edge").hidden, false);
});

test("the edge peeks the rail back in, and lets it go again", () => {
  const app = mount({ prefs: { [PREFS.collapsed]: true } });

  app.el("edge").dispatch("pointerenter");
  assert.ok(app.root().hasAttribute("peeking"));

  app.el("rail").dispatch("pointerleave");
  assert.ok(app.root().hasAttribute("peeking"), "not the instant the pointer leaves");

  app.advance(400);
  assert.equal(app.root().hasAttribute("peeking"), false, "but shortly after");
});

test("the peek is held open while a menu is up, so the rail cannot slide away", () => {
  const app = mount({ prefs: { [PREFS.collapsed]: true } });

  app.el("edge").dispatch("pointerenter");
  app.el("menu").hidden = false;
  app.el("rail").dispatch("pointerleave");

  app.advance(400);
  assert.ok(app.root().hasAttribute("peeking"), "held");

  app.el("menu").hidden = true;
  app.advance(400);
  assert.equal(app.root().hasAttribute("peeking"), false, "released");
});

test("fullscreen takes the rail off the screen and gives its strip back", () => {
  const app = mount();

  app.setRootAttribute("inDOMFullscreen", "true");

  assert.ok(app.root().hasAttribute("fullscreen"));
  assert.equal(app.browser.getAttribute("sine-web-panels-side"), null);
  assert.equal(app.appContent.style.has("margin-inline-end"), false);

  app.setRootAttribute("inDOMFullscreen", null);

  assert.equal(app.root().hasAttribute("fullscreen"), false);
  assert.ok(
    app.browser.style.getPropertyValue("--sine-web-panels-reserved-inline-size"),
    "and puts it back afterwards"
  );
});

test("native window fullscreen keeps the rail and its reserved strip", () => {
  const app = mount();

  // Zen sets inFullscreen for native macOS/F11 fullscreen too. The rail is
  // still browser chrome there, so it must remain available.
  app.setRootAttribute("inFullscreen", "true");

  assert.equal(app.root().hasAttribute("fullscreen"), false, "the rail stays rendered");
  assert.equal(app.browser.getAttribute("sine-web-panels-side"), "right");
  assert.ok(app.appContent.style.has("margin-inline-end"), "its strip stays reserved");
});

test("the rail moves when Zen's sidebar changes side", () => {
  const app = mount();
  assert.equal(app.root().getAttribute("side"), "right");
  assert.ok(app.appContent.style.has("margin-inline-end"));

  app.setRootAttribute("zen-right-side", "true");

  assert.equal(app.root().getAttribute("side"), "left", "opposite Zen's sidebar");
  assert.equal(app.browser.getAttribute("sine-web-panels-side"), "left");
  assert.ok(app.appContent.style.has("margin-inline-start"), "the strip swaps sides");
  assert.equal(app.appContent.style.has("margin-inline-end"), false, "and vacates the old one");
});

test("the configured shortcut toggles the rail", () => {
  const app = mount();

  app.document.dispatch("keydown", keydown("KeyB", { ctrlKey: true, altKey: true }));
  assert.ok(app.root().hasAttribute("collapsed"));

  app.document.dispatch("keydown", keydown("KeyB", { ctrlKey: true, altKey: true }));
  assert.equal(app.root().hasAttribute("collapsed"), false);
});

test("the shortcut is dormant in fullscreen", () => {
  const app = mount();
  app.setRootAttribute("inDOMFullscreen", "true");

  app.document.dispatch("keydown", keydown("KeyB", { ctrlKey: true, altKey: true }));

  assert.equal(
    app.prefs.getBoolPref(PREFS.collapsed, false),
    false,
    "no invisible rail toggling behind a fullscreen video"
  );
});

// A right-hand panel open in an 800px page, with a 1506px width saved from a
// larger window. The fake lays nothing out: the panel's box is set to the
// width the controller put on it.
function mountForDrag() {
  const displayWidth = app =>
    Number.parseInt(app.document.documentElement.style.getPropertyValue("--sine-web-panels-width"), 10);
  const app = mount({
    prefs: {
      [PREFS.width]: "1506",
      [PREFS.items]: JSON.stringify([{ type: "panel", id: "panel-1", url: "https://mail.example/" }]),
    },
    viewportWidth: 800,
  });
  app.addTab({ url: "https://plane.example/", select: true });
  app.root().querySelector('[data-item-id="panel-1"]').dispatch("click");
  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  const shown = displayWidth(app);
  assert.ok(shown < 800, "clamped to the page");
  browser.rect = { top: 0, left: 780 - shown, width: shown, height: 900 };
  browser.closest(".browserContainer").rect = browser.rect;

  const grip = browser.rect.left - 4;
  const send = (type, dx = 0, pointerId = 1) =>
    app.document.dispatch(type, { button: 0, pointerId, clientX: grip + dx, clientY: 300 });
  return { app, shown, send, width: () => displayWidth(app), saved: () => app.prefs.getStringPref(PREFS.width) };
}

test("pressing and releasing the resize grip without dragging keeps the saved width", () => {
  const { app, shown, send, saved, width } = mountForDrag();

  send("pointerdown");
  assert.equal(app.root().getAttribute("resizing"), "true", "the grip was hit");
  send("pointerup");
  assert.equal(saved(), "1506");
  assert.equal(width(), shown);
  assert.equal(app.root().hasAttribute("resizing"), false);
});

test("a drag that ends at the width it began with keeps the saved width", () => {
  const { shown, send, saved, width } = mountForDrag();

  send("pointerdown");
  send("pointermove", 100);
  send("pointermove", -300); // Outwards, into the maximum it already had.
  send("pointerup", -300);
  assert.equal(saved(), "1506");
  assert.equal(width(), shown);
});

test("a window resize during a press on the grip is not taken for a drag", () => {
  const { app, send, saved } = mountForDrag();

  send("pointerdown");
  app.window.innerWidth = 700;
  app.appContent.rect = { top: 0, left: 0, width: 700, height: 900 };
  app.document.dispatch("resize");
  send("pointerup");
  assert.equal(saved(), "1506");
});

test("a real drag of the resize grip is saved", () => {
  const { app, shown, send, saved, width } = mountForDrag();

  send("pointerdown");
  send("pointermove", 100);
  assert.equal(saved(), "1506", "not before the release");
  send("pointerup", 100);
  assert.equal(saved(), String(shown - 100));
  assert.equal(width(), shown - 100);
});

test("a resize event between the last move and the release does not undo the drag", () => {
  const { app, shown, send, saved, width } = mountForDrag();

  send("pointerdown");
  send("pointermove", 100);
  app.document.dispatch("resize"); // Must not decide what the release saves.
  send("pointerup", 100);
  assert.equal(saved(), String(shown - 100));
  assert.equal(width(), shown - 100, "what is shown is what was saved");
});

test("a press on the grip that jitters is not a drag, and past the threshold it is", () => {
  const { shown, send, saved, width } = mountForDrag();

  send("pointerdown");
  send("pointermove", 3);
  send("pointermove", -3);
  send("pointermove", 3);
  assert.equal(width(), shown, "nothing moves yet");
  send("pointerup", 3);
  assert.equal(saved(), "1506");

  send("pointerdown");
  send("pointermove", 4);
  assert.equal(width(), shown - 4, "the panel is where the pointer is, not 4px behind");
  send("pointermove", 2);
  assert.equal(width(), shown - 2, "once dragging, small distances count");
  send("pointerup", 2);
  assert.equal(saved(), String(shown - 2));
});

test("another pointer being cancelled does not end the drag", () => {
  const { app, shown, send, saved, width } = mountForDrag();

  send("pointerdown", 0, 1);
  send("pointermove", 100, 1);
  send("pointercancel", 0, 2);
  assert.equal(width(), shown - 100);
  assert.ok(app.root().hasAttribute("resizing"));
  send("pointerup", 100, 1);
  assert.equal(saved(), String(shown - 100));
});

test("a drag started while the panel animates out ends with the panel", () => {
  const { app, shown, send, saved, width } = mountForDrag();

  app.document.dispatch("keydown", keydown("Escape", { key: "Escape" }));
  assert.ok(app.root().hasAttribute("closing"), "still on its way out");
  send("pointerdown");
  assert.ok(app.root().hasAttribute("resizing"), "and its grip still answers");
  send("pointermove", 100);
  app.advance(90);
  assert.equal(app.root().hasAttribute("closing"), false);
  assert.equal(app.root().hasAttribute("resizing"), false);
  assert.equal(width(), shown);
  send("pointerup", 100);
  assert.equal(saved(), "1506");
});

for (const [how, abandon] of [
  ["cancelled by the system", ({ send }) => send("pointercancel")],
  ["cut short by the panel closing", ({ app }) =>
    app.document.dispatch("keydown", keydown("Escape", { key: "Escape" }))],
]) {
  test(`a drag ${how} is dropped, not saved`, () => {
    const drag = mountForDrag();
    const { app, shown, send, saved, width } = drag;

    send("pointerdown");
    send("pointermove", 100);
    abandon(drag);
    assert.equal(width(), shown, "back to the width it had");
    assert.equal(app.root().hasAttribute("resizing"), false);
    send("pointermove", 200);
    assert.equal(width(), shown, "the pointer no longer drags");
    send("pointerup", 200);
    assert.equal(saved(), "1506");
  });
}

// Over a parent-process page (about:robots, about:preferences) the window's
// listeners get the page's own events, with clientX/Y counted from the page's
// corner, and all its coordinates, screenX/Y too, divided by its zoom. This page
// starts at 186,40 in a window whose inside is at 1000,500.
function overPage(app, type, x, y, zoom = 1) {
  app.window.devicePixelRatio = 1.25;
  app.window.mozInnerScreenX = 1000;
  app.window.mozInnerScreenY = 500;
  const page = { nodeType: 9, defaultView: { devicePixelRatio: 1.25 * zoom } };
  const target = { nodeType: 1, ownerDocument: page, closest: () => null };
  for (const at of [target, { ...page, closest: () => null }]) {
    app.document.dispatch(type, {
      target: at, button: 0, pointerId: 1,
      clientX: (x - 186) / zoom, clientY: (y - 40) / zoom,
      screenX: (x + 1000) / zoom, screenY: (y + 500) / zoom,
    });
  }
}

for (const zoom of [1, 1.5]) {
  test(`a drag that crosses a parent-process page at zoom ${zoom} follows the pointer, not the page's coordinates`, () => {
    const { app, shown, send, saved, width } = mountForDrag();
    const grip = 780 - shown - 4;

    send("pointerdown");
    overPage(app, "pointermove", grip + 40, 300, zoom);
    assert.equal(width(), shown - 40);
    overPage(app, "pointerup", grip + 40, 300, zoom);
    assert.equal(saved(), String(shown - 40));
  });
}

test("only a press that is really on the grip starts a resize over a parent-process page", () => {
  const { app, shown, width } = mountForDrag();
  const grip = 780 - shown - 4;

  overPage(app, "pointerdown", grip + 186, 300);
  assert.equal(app.root().hasAttribute("resizing"), false, "its page coordinates match the grip, it does not");
  overPage(app, "pointermove", grip + 186, 300);
  assert.equal(app.document.documentElement.hasAttribute("sine-web-panels-resizer-hover"), false);
  overPage(app, "pointerdown", grip, 920, 1.5);
  assert.equal(app.root().hasAttribute("resizing"), false, "below the panel, though not in page coordinates");
  overPage(app, "pointerdown", grip, 300);
  assert.ok(app.root().hasAttribute("resizing"));
  app.document.dispatch("pointermove", { button: 0, pointerId: 1, clientX: grip + 40, clientY: 300 });
  assert.equal(width(), shown - 40, "and the drag counts from where the pointer was");
});

test("a click on a parent-process page beside the panel closes it, wherever its page coordinates fall", () => {
  const { app } = mountForDrag();
  app.advance(1000);

  // 30,300 is left of the panel (66 to 780)...
  overPage(app, "click", 30, 300);
  app.advance(90);
  assert.equal(app.root().hasAttribute("open"), false);

  // ...and so is a click whose page coordinates land inside it.
  const wide = mountForDrag();
  wide.app.advance(1000);
  const browser = wide.app.window.gBrowser.selectedTab.linkedBrowser;
  browser.rect = { top: 0, left: 100, width: 300, height: 900 };
  overPage(wide.app, "click", 500, 300);
  wide.app.advance(90);
  assert.equal(wide.app.root().hasAttribute("open"), false);
});

test("a custom handle colour is applied, and clearing it hands back to the theme", () => {
  const app = mount({ prefs: { "sine.web-panels.resizer-color": "#3b82f6" } });
  const root = app.document.documentElement;

  assert.equal(root.style.getPropertyValue("--sine-web-panels-accent"), "#3b82f6");

  app.prefs.setStringPref("sine.web-panels.resizer-color", "");
  assert.equal(
    root.style.has("--sine-web-panels-accent"),
    false,
    "removed, so the stylesheet's chain wins again"
  );
});

test("a colour that could escape the declaration never reaches the DOM", () => {
  const app = mount();

  app.prefs.setStringPref("sine.web-panels.resizer-color", "red; background: url(x)");

  assert.equal(app.document.documentElement.style.has("--sine-web-panels-accent"), false);
});

// --------------------------------------------------------------------------
// The window must never rest on a panel's backing tab. Two ways it got there:
// restoring a session saved with a panel open, and picking the panel's own
// site out of the address bar — UrlbarProviderOpenTabs does not filter hidden
// tabs, so backings are offered as switch-to-tab candidates. Once there, the
// page fills the window with no panel around it and no panel will open at all.
// --------------------------------------------------------------------------

// The harness's selectedTab fires TabSelect on assignment, as the browser's
// does, so selecting a tab below is the whole gesture.

test("selecting a panel's backing tab hands the window straight back", () => {
  const app = mount();
  const ordinary = app.addTab();
  const backing = app.addTab({ panelId: "panel-1", hidden: true });

  app.window.gBrowser.selectedTab = backing;

  assert.equal(
    app.window.gBrowser.selectedTab,
    ordinary,
    "the window cannot be left displaying a backing tab"
  );
});

test("an ordinary tab is left selected", () => {
  const app = mount();
  const first = app.addTab();
  const second = app.addTab();

  app.window.gBrowser.selectedTab = second;

  assert.equal(app.window.gBrowser.selectedTab, second, "no meddling");
  assert.notEqual(app.window.gBrowser.selectedTab, first);
});

test("the recovery holds when the backing is the tab a search landed on", () => {
  // Same invariant from the other entrance: no restart involved, the address
  // bar simply offered a hidden backing as a switch-to-tab candidate.
  const app = mount();
  app.addTab();
  const backing = app.addTab({ panelId: "panel-1", hidden: true });

  app.window.gBrowser.selectedTab = backing;
  // And again, in case the first correction is itself re-overridden — session
  // restore re-selects its own idea of the selected tab after we have run.
  app.window.gBrowser.selectedTab = backing;

  assert.notEqual(app.window.gBrowser.selectedTab, backing);
});

test("correcting the selection cannot set off another correction", () => {
  // The regression this pins: the guard used to open the panel it had just
  // taken the selection from. #openSurface selects that panel's tab on
  // purpose, and #activeId is only set after it returns, so the TabSelect
  // that fired looked like another stray backing — and round it went. Zen
  // crawled and every panel stopped working.
  const app = mount();
  const ordinary = app.addTab();
  const backing = app.addTab({ panelId: "panel-1", hidden: true });

  let selections = 0;
  const gBrowser = app.window.gBrowser;
  let current = backing;
  // Counting every assignment is the point here, so the harness's own
  // accessor is replaced by one that also keeps score.
  Object.defineProperty(gBrowser, "selectedTab", {
    configurable: true,
    get: () => current,
    set(tab) {
      current = tab;
      selections += 1;
      assert.ok(selections < 10, "the guard is looping");
      gBrowser.tabContainer.dispatch("TabSelect", { target: tab });
    },
  });

  gBrowser.tabContainer.dispatch("TabSelect", { target: backing });

  assert.equal(gBrowser.selectedTab, ordinary);
  assert.ok(selections <= 2, `settled in ${selections} selection(s)`);
});

// --------------------------------------------------------------------------
// Opening a panel selects its backing tab on purpose — that is how extensions
// resolve the panel's site. The guard above must recognise that as the
// controller's own doing, or it undoes every panel the moment it opens: the
// TabSelect it fires arrives before #activeId is assigned, so to the guard the
// backing looked stray, and the window was handed to the first ordinary tab
// instead. Every panel "opened" whatever tab happened to be first in the strip.
// --------------------------------------------------------------------------

function mountWithPanels(urls) {
  const items = urls.map((url, index) => ({ type: "panel", id: `panel-${index + 1}`, url }));
  const app = mount({ prefs: { [PREFS.items]: JSON.stringify(items) } });
  const ordinary = app.addTab({ url: "https://plane.example/", select: true });
  return { app, ordinary, items };
}

function railButton(app, id) {
  return app.root().querySelector(`[data-item-id="${id}"]`);
}

test("opening a panel from the rail leaves it open, on its own tab", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("click");

  const selected = app.window.gBrowser.selectedTab;
  assert.equal(app.root().getAttribute("open"), "true", "the panel is open");
  assert.equal(app.root().getAttribute("active"), "panel-1");
  assert.equal(selected.getAttribute("sine-web-panel-id"), "panel-1", "its backing holds the selection");
  assert.notEqual(selected, ordinary, "the window was not handed back to the first ordinary tab");
  assert.ok(
    selected.linkedPanel.classList.contains("sine-web-panels-overlay"),
    "and its container is the overlay"
  );
});

test("the underlying tab is marked for viewport transparency without adding a scrim", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("click");

  assert.ok(
    ordinary.linkedPanel.classList.contains("sine-web-panels-parent-background"),
    "the background tab receives the transparency hook"
  );
  assert.equal(Boolean(app.el("backdrop")), false, "no black overlay is mounted in Zen chrome or the page frame");

  railButton(app, "panel-1").dispatch("click");
  app.advance(100);

  assert.equal(ordinary.linkedPanel.classList.contains("sine-web-panels-parent-background"), false);
});

test("only the page behind is dimmed — never the panel, not even after switching panels", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/", "https://plane.example/app"]);
  // Compare labels, never the tab objects: a failing deepEqual on fake tabs
  // serialises the whole circular fake DOM and ran WSL out of memory
  // (2026-10-02).
  const label = tab => tab.getAttribute("sine-web-panel-id") ?? "ordinary";
  const dimmed = () =>
    [...app.window.gBrowser.tabs]
      .filter(tab => tab.linkedPanel.classList.contains("sine-web-panels-parent-background"))
      .map(label);

  railButton(app, "panel-1").dispatch("click");
  assert.deepEqual(dimmed(), [label(ordinary)], "exactly one dimmed container: the parent tab's");

  railButton(app, "panel-2").dispatch("click");
  app.advance(100);
  assert.deepEqual(dimmed(), [label(ordinary)], "the switch neither dims a panel nor drops the parent's dimming");
  assert.equal(
    app.window.gBrowser.selectedTab.linkedPanel.classList.contains("sine-web-panels-parent-background"),
    false,
    "the visible panel is drawn at full opacity"
  );
});

test("switching panels moves the selection to the new panel's tab", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/", "https://plane.example/app"]);

  railButton(app, "panel-1").dispatch("click");
  railButton(app, "panel-2").dispatch("click");

  const selected = app.window.gBrowser.selectedTab;
  assert.equal(app.root().getAttribute("active"), "panel-2");
  assert.equal(selected.getAttribute("sine-web-panel-id"), "panel-2");
  assert.notEqual(selected, ordinary);
});

test("closing a panel hands the window back to the tab it opened over", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("click");
  railButton(app, "panel-1").dispatch("click");
  app.advance(100);

  assert.equal(app.root().hasAttribute("open"), false);
  assert.equal(app.window.gBrowser.selectedTab, ordinary);
});

test("a stray backing is still corrected while another panel is open", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const stray = app.addTab({ panelId: "panel-9", hidden: true });

  railButton(app, "panel-1").dispatch("click");
  app.window.gBrowser.selectedTab = stray;

  assert.notEqual(app.window.gBrowser.selectedTab, stray);
});

// --------------------------------------------------------------------------
// The navigation controls live in the panel's frame and act on its browser.
// --------------------------------------------------------------------------

function navOf(app) {
  return app.window.gBrowser.selectedTab.linkedPanel.querySelector(".sine-web-panels-nav");
}

test("opening a panel mounts back, forward, reload and home beside it", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("click");

  const nav = navOf(app);
  assert.ok(nav, "the controls are in the panel frame");
  assert.equal(nav.getAttribute("aria-orientation"), "vertical");
  assert.deepEqual(
    [...nav.querySelectorAll(".sine-web-panels-nav-button")].map(button => button.getAttribute("aria-label")),
    ["Back", "Forward", "Reload", "Home (reset this panel)", "Open in Split View"]
  );
  assert.equal(nav.querySelector(".sine-web-panels-nav-back").hidden, true, "no history yet");
  assert.equal(nav.querySelector(".sine-web-panels-nav-forward").hidden, true);
});

test("pin becomes available after an eligible panel surface opens", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  installSplitView(app);

  railButton(app, "panel-1").dispatch("click");

  assert.equal(
    navOf(app).querySelector(".sine-web-panels-nav-pin").hidden,
    false,
    "the native split action appears once the panel knows its parent tab"
  );
});

test("navigation order defaults to history first and updates from its setting", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");

  const nav = navOf(app);
  assert.deepEqual(
    [...nav.querySelectorAll(".sine-web-panels-nav-button")].map(button => button.getAttribute("aria-label")),
    ["Back", "Forward", "Reload", "Home (reset this panel)", "Open in Split View"],
    "the existing order remains the default"
  );

  app.prefs.setStringPref(PREFS.navigationOrder, "home-first");

  assert.deepEqual(
    [...nav.querySelectorAll(".sine-web-panels-nav-button")].map(button => button.getAttribute("aria-label")),
    ["Home (reset this panel)", "Reload", "Back", "Forward", "Open in Split View"],
    "the alternative puts reset and refresh before history"
  );
});

test("panel navigation buttons opt out of Zen's global squircle shape", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("click");

  for (const button of navOf(app).querySelectorAll(".sine-web-panels-nav-button")) {
    assert.ok(
      button.classList.contains("no-squircles"),
      "Zen's Glance controls stay circular even when the global squircle preference is on"
    );
  }
});

function installSplitView(app, { maxTabs = 4, groupTabs = [], splitResult = "success" } = {}) {
  const calls = [];
  const group = { tabs: [...groupTabs] };
  app.window.gZenViewSplitter = {
    MAX_TABS: maxTabs,
    _data: groupTabs.length ? [group] : [],
    splitTabs(tabs, layout, initialIndex) {
      calls.push({ tabs, layout, initialIndex });
      if (splitResult === "failure") {
        return undefined;
      }
      for (const tab of tabs) {
        if (!group.tabs.includes(tab)) {
          group.tabs.push(tab);
          tab.splitView = true;
        }
      }
      if (!this._data.length) {
        this._data.push(group);
      }
      app.window.gBrowser.selectedTab = tabs[initialIndex];
      return group;
    },
  };
  return { calls, group };
}

test("pin opens the panel's current location in a native split view, then closes the panel", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);
  const split = installSplitView(app);

  railButton(app, "panel-1").dispatch("click");
  app.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec = "https://mail.example/inbox/42";
  navOf(app).querySelector(".sine-web-panels-nav-pin").dispatch("click");

  assert.equal(split.calls.length, 1, "Zen receives one split request");
  assert.equal(split.calls[0].layout, "vsep", "the split opens left-to-right");
  assert.equal(split.calls[0].initialIndex, 1, "the new right-hand tab is selected");
  assert.equal(split.calls[0].tabs[0], ordinary, "the existing page stays on the left");
  assert.equal(split.calls[0].tabs[1].linkedBrowser.currentURI.spec, "https://mail.example/inbox/42");
  assert.equal(app.root().hasAttribute("open"), false, "the Web Panel closes after the native split succeeds");
});

// --------------------------------------------------------------------------
// No load the mod starts may use the system principal (security audit
// 2026-10-02): with it, a redirect to file:/about:/chrome: is not checked.
// Principals are compared by kind and origin, never as objects.
// --------------------------------------------------------------------------

const principalOf = load => `${load.principal?.kind}:${load.principal?.origin}`;

test("panel creation, Split View and Home load as the site itself, never as the system", () => {
  const { app } = mountWithPanels(["https://mail.example/inbox"]);
  installSplitView(app);
  const gBrowser = app.window.gBrowser;

  railButton(app, "panel-1").dispatch("click");
  const browser = gBrowser.selectedTab.linkedBrowser;
  browser.currentURI.spec = "https://mail.example/thread/7";
  navOf(app).querySelector(".sine-web-panels-nav-pin").dispatch("click");
  assert.deepEqual(
    gBrowser.loads.map(load => `${load.via} ${principalOf(load)}`),
    ["addTab content:https://mail.example", "addTab content:https://mail.example"],
    "the panel tab and the split tab"
  );

  railButton(app, "panel-1").dispatch("click");
  let homePrincipal = null;
  gBrowser.selectedTab.linkedBrowser.loadURI = (_uri, options) => (homePrincipal = options.triggeringPrincipal);
  navOf(app).querySelector(".sine-web-panels-nav-home").dispatch("click");
  assert.equal(`${homePrincipal?.kind}:${homePrincipal?.origin}`, "content:https://mail.example");
});

test("the finder's search row asks the default engine and opens the result as that site", async () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const opened = [];
  app.window.openWebLinkIn = (url, where, params) => opened.push(`${where} ${url} ${params.triggeringPrincipal?.kind}`);
  const previous = globalThis.Services.search;
  globalThis.Services.search = {
    getDefault: async () => ({
      getSubmission: query => ({ uri: { spec: `https://search.example/?q=${encodeURIComponent(query)}` } }),
    }),
  };
  try {
    app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
    const input = app.document.querySelector("#sine-web-panels-finder input");
    input.value = "javascript:alert(1)";
    input.dispatch("input");
    app.document.getElementById("sine-web-panels-finder").dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, ["tab https://search.example/?q=javascript%3Aalert(1) content"], "typed text is a search, never a URL to load");
  } finally {
    globalThis.Services.search = previous;
  }
});

// --------------------------------------------------------------------------
// A restored panel tab comes back wherever the session saved it. The mod only
// remembers same-origin URLs, so a cross-origin page from the session (an
// auth provider, a followed link) is sent back to the panel's own site once.
// --------------------------------------------------------------------------

function restoredPanelAt(url) {
  const { app } = mountWithPanels(["https://mail.example/inbox"]);
  const tab = app.addTab({ url });
  app.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-1");
  const loads = [];
  tab.linkedBrowser.loadURI = (uri, options) =>
    loads.push(`${uri.spec} ${options.triggeringPrincipal?.kind}:${options.triggeringPrincipal?.origin}`);
  app.notify("sessionstore-windows-restored");
  return { app, tab, browser: tab.linkedBrowser, loads };
}

test("a panel restored on another site's page is sent back to its own site", () => {
  const { tab, loads } = restoredPanelAt("https://accounts.example/login");

  assert.equal(tab.getAttribute("sine-web-panel-id"), "panel-1", "adopted as the panel's backing");
  assert.deepEqual(loads, ["https://mail.example/inbox content:https://mail.example"]);
});

test("a lazily restored panel is checked when its page first arrives, and only then", () => {
  const { app, browser, loads } = restoredPanelAt("about:blank");
  assert.deepEqual(loads, [], "nothing to judge on a blank page");

  browser.currentURI.spec = "https://phish.example/";
  progress(app, browser).commit();
  assert.deepEqual(loads, ["https://mail.example/inbox content:https://mail.example"]);

  browser.currentURI.spec = "https://docs.example/shared";
  progress(app, browser).commit();
  assert.equal(loads.length, 1, "after the first check, where the user goes is the user's business");
});

test("a panel restored on its own site is left where it was", () => {
  const { loads } = restoredPanelAt("https://mail.example/thread/7");

  assert.deepEqual(loads, []);
});

// --------------------------------------------------------------------------
// Page titles are page-controlled text, so none is written to prefs: the
// site name taken from one lives in memory for the session (the finder can
// match "gmail" on mail.google.com) and is gone after a restart. Older
// versions persisted it; that pref is removed at startup.
// --------------------------------------------------------------------------

const TITLES_PREF = "sine.web-panels.last-titles";
const prefsAtRest = app => [...app.prefs.values.values()].map(String).join("\n");

test("titles stored by older versions are removed at startup, whatever they hold", () => {
  const items = [
    { type: "panel", id: "panel-1", url: "https://mail.example/" },
    { type: "panel", id: "panel-2", url: "https://hr.example/" },
    { type: "panel", id: "panel-3", url: "https://docs.example/" },
  ];
  const app = mount({
    prefs: {
      [PREFS.items]: JSON.stringify(items),
      [TITLES_PREF]: JSON.stringify({
        "panel-1": "Inbox (1,140) - someone@gmail.com - Gmail",
        "panel-2": "Payroll Q4",
        "panel-3": "Notes - Jane Doe",
      }),
    },
  });

  assert.equal(app.prefs.values.has(TITLES_PREF), false);
});

test("no page title reaches prefs: delimiter-free, trailing personal data, or a site name", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");
  const tab = app.window.gBrowser.selectedTab;

  for (const label of ["Payroll Q4", "Notes - Jane Doe", "(3) Inbox - someone@gmail.com - Gmail"]) {
    tab.label = label;
    app.window.gBrowser.tabContainer.dispatch("TabAttrModified", { target: tab });
  }

  const atRest = prefsAtRest(app);
  for (const fragment of ["Payroll", "Jane Doe", "someone@", "Gmail"]) {
    assert.equal(atRest.includes(fragment), false, `"${fragment}" is not persisted`);
  }
  assert.equal(app.prefs.values.has(TITLES_PREF), false);
});

test("the finder matches a panel by its page's site name during the session, not after a restart", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");
  const tab = app.window.gBrowser.selectedTab;
  tab.label = "Inbox - Gmail";
  app.window.gBrowser.tabContainer.dispatch("TabAttrModified", { target: tab });
  tab.label = "";

  const finderPanels = target => {
    target.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
    const input = target.document.querySelector("#sine-web-panels-finder input");
    input.value = "gmail";
    input.dispatch("input");
    return target.document.querySelectorAll(".sine-web-panels-finder-panel").length > 0;
  };
  assert.equal(finderPanels(app), true, "found by the remembered site name");

  const restarted = mount({ prefs: Object.fromEntries(app.prefs.values) });
  assert.equal(finderPanels(restarted), false, "nothing page-derived survives the restart");
});

// --------------------------------------------------------------------------
// Moving a panel to another site makes where it was on the old one stale:
// neither the next open nor a restored session may go back there.
// --------------------------------------------------------------------------

const URLS_PREF = "sine.web-panels.last-urls";
const lastUrls = app => JSON.parse(app.prefs.getStringPref(URLS_PREF, "{}"));

function editPanel(app, id, url) {
  railButton(app, id).dispatch("contextmenu");
  [...app.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Edit Web Panel")
    .dispatch("click");
  const editor = app.document.getElementById("sine-web-panels-editor");
  editor.querySelector("#sine-web-panels-url-input").value = url;
  editor.querySelector("#sine-web-panels-editor-content").dispatch("submit");
}

test("editing a panel to another site forgets where it was on the old one, and its page name", () => {
  const { app } = mountWithPanels(["https://old.example/"]);
  app.prefs.setStringPref(URLS_PREF, JSON.stringify({ "panel-1": "https://old.example/thread/7" }));
  railButton(app, "panel-1").dispatch("click");
  const oldTab = app.window.gBrowser.selectedTab;
  oldTab.label = "Inbox - Gmail";
  app.window.gBrowser.tabContainer.dispatch("TabAttrModified", { target: oldTab });

  editPanel(app, "panel-1", "https://new.example/");

  assert.equal(lastUrls(app)["panel-1"], undefined);
  app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
  const input = app.document.querySelector("#sine-web-panels-finder input");
  input.value = "gmail";
  input.dispatch("input");
  assert.equal(app.document.querySelectorAll(".sine-web-panels-finder-panel").length, 0, "the old site's name is gone");
  app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
  railButton(app, "panel-1").dispatch("click");
  assert.equal(app.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec, "https://new.example/");
});

test("editing a panel within its own site keeps where it was", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  app.prefs.setStringPref(URLS_PREF, JSON.stringify({ "panel-1": "https://mail.example/thread/7" }));

  editPanel(app, "panel-1", "https://mail.example/u/1/");

  assert.equal(lastUrls(app)["panel-1"], "https://mail.example/thread/7");
});

test("a stale other-site location left by an older version is dropped at startup and never restored", () => {
  const items = [{ type: "panel", id: "panel-1", url: "https://new.example/" }];
  const app = mount({
    prefs: {
      [PREFS.items]: JSON.stringify(items),
      [URLS_PREF]: JSON.stringify({ "panel-1": "https://old.example/thread/7", "panel-gone": "https://gone.example/" }),
    },
  });
  assert.deepEqual(lastUrls(app), {}, "neither the other-site entry nor the deleted panel's survives");

  // The same state arriving after startup (another window wrote it) still never wins.
  app.prefs.setStringPref(URLS_PREF, JSON.stringify({ "panel-1": "https://old.example/thread/7" }));
  const tab = app.addTab({ url: "https://old.example/thread/7" });
  app.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-1");
  const loads = [];
  tab.linkedBrowser.loadURI = uri => loads.push(uri.spec);
  app.notify("sessionstore-windows-restored");

  assert.deepEqual(loads, ["https://new.example/"]);
});

test("edit, restart, restore: the panel comes back on its new site", () => {
  const { app } = mountWithPanels(["https://old.example/"]);
  app.prefs.setStringPref(URLS_PREF, JSON.stringify({ "panel-1": "https://old.example/thread/7" }));
  editPanel(app, "panel-1", "https://new.example/");

  const restarted = mount({ prefs: Object.fromEntries(app.prefs.values) });
  const tab = restarted.addTab({ url: "https://old.example/thread/7" });
  restarted.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-1");
  const loads = [];
  tab.linkedBrowser.loadURI = uri => loads.push(uri.spec);
  restarted.notify("sessionstore-windows-restored");

  assert.deepEqual(loads, ["https://new.example/"]);
});

test("setting the current page of another site as home forgets the old site's location", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  app.prefs.setStringPref(URLS_PREF, JSON.stringify({ "panel-1": "https://mail.example/thread/7" }));
  railButton(app, "panel-1").dispatch("click");
  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.currentURI.spec = "https://workspace.example/u/2/";

  railButton(app, "panel-1").dispatch("contextmenu");
  [...app.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Set current page as home")
    .dispatch("click");

  assert.equal(items(app)[0].url, "https://workspace.example/u/2/");
  assert.equal(lastUrls(app)["panel-1"], undefined);
  assert.notEqual(app.window.gBrowser.tabs.find(tab => tab.linkedBrowser === browser)?.closing, true, "the page being made home stays open");
  assert.equal(app.root().getAttribute("open"), "true");
});

test("Set current page as home keeps a name given in another window", () => {
  const named = { prefs: { [PREFS.items]: JSON.stringify([{ type: "panel", id: "panel-1", url: "https://mail.example/", name: "Mail" }]) } };
  const a = mount(named);
  a.addTab({ url: "https://plane.example/", select: true });
  const b = mount(named);
  b.addTab({ url: "https://plane.example/", select: true });
  globalThis.Services.prefs = a.prefs;
  railButton(b, "panel-1").dispatch("click");
  b.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec = "https://mail.example/u/1/";

  railButton(a, "panel-1").dispatch("contextmenu");
  [...a.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Edit Web Panel")
    .dispatch("click");
  a.document.getElementById("sine-web-panels-name-input").value = "Work mail";
  a.document.getElementById("sine-web-panels-editor-content").dispatch("submit");

  railButton(b, "panel-1").dispatch("contextmenu");
  [...b.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Set current page as home")
    .dispatch("click");

  assert.equal(items(a)[0].url, "https://mail.example/u/1/");
  assert.equal(items(a)[0].name, "Work mail");
});

test("another window still on the old site cannot write it back after a cross-origin edit", () => {
  const { app: a } = mountWithPanels(["https://old.example/"]);
  const { app: b } = mountWithPanels(["https://old.example/"]);
  globalThis.Services.prefs = a.prefs; // real windows share one pref branch
  railButton(b, "panel-1").dispatch("click");
  const bBrowser = b.window.gBrowser.selectedTab.linkedBrowser;
  bBrowser.currentURI.spec = "https://old.example/inbox";
  progress(b, bBrowser).commit();
  assert.equal(lastUrls(a)["panel-1"], "https://old.example/inbox", "before the edit, B's location is remembered");

  editPanel(a, "panel-1", "https://new.example/");
  assert.equal(lastUrls(a)["panel-1"], undefined);

  bBrowser.currentURI.spec = "https://old.example/secret/thread/9";
  progress(b, bBrowser).commit();

  assert.equal(lastUrls(a)["panel-1"], undefined, "window B's stale copy of the panel list does not decide");
});

function lazyRestoreInB() {
  const { app: a } = mountWithPanels(["https://old.example/"]);
  const { app: b } = mountWithPanels(["https://old.example/"]);
  globalThis.Services.prefs = a.prefs; // real windows share one pref branch
  const tab = b.addTab({ url: "about:blank" });
  b.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-1");
  const loads = [];
  tab.linkedBrowser.loadURI = uri => loads.push(uri.spec);
  b.notify("sessionstore-windows-restored");
  editPanel(a, "panel-1", "https://new.example/");
  return { a, b, browser: tab.linkedBrowser, loads };
}

test("restore follows a home address changed in another window, not this window's copy", () => {
  const { b, browser, loads } = lazyRestoreInB();

  browser.currentURI.spec = "https://old.example/thread/7";
  progress(b, browser).commit();

  assert.deepEqual(loads, ["https://new.example/"]);
});

test("restore leaves a tab already on the new home's site there, whatever this window last drew", () => {
  const { a, b, browser, loads } = lazyRestoreInB();

  browser.currentURI.spec = "https://new.example/inbox";
  progress(b, browser).commit();

  assert.deepEqual(loads, [], "a stale copy would send it back to the old site");
  assert.equal(lastUrls(a)["panel-1"], "https://new.example/inbox", "and the page on the new site is remembered");
});

test("a restored tab for a panel deleted in another window is removed, not adopted", () => {
  const { app: a } = mountWithPanels(["https://mail.example/", "https://chat.example/"]);
  const { app: b } = mountWithPanels(["https://mail.example/", "https://chat.example/"]);
  globalThis.Services.prefs = a.prefs;
  const tab = b.addTab({ url: "https://chat.example/room/4" });
  b.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-2");

  railButton(a, "panel-2").dispatch("contextmenu");
  [...a.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Delete Web Panel")
    .dispatch("click");
  b.notify("sessionstore-windows-restored");

  assert.equal(tab.closing, true);
  assert.equal(tab.getAttribute("sine-web-panel-id"), null);
});

// Windows on one pref branch, as in Firefox: every window observes the panel
// list, so an edit in one reaches the others' rails and panel tabs.
function secondWindow(a) {
  const b = mount({ sharedPrefs: a.prefs });
  b.addTab({ url: "https://plane.example/", select: true });
  return b;
}

test("a restored tab re-homed in another window after adoption is unloaded and reopens on the new site", () => {
  // Measured in Zen 1.22.1b: a lazily restored tab reports its saved URL, so
  // the restore check runs at adoption, before any later edit.
  const { app: a } = mountWithPanels(["https://old.example/"]);
  const b = secondWindow(a);
  const tab = b.addTab({ url: "https://old.example/deep" });
  b.window.SessionStore.setCustomTabValue(tab, "sineWebPanelBacking", "panel-1");
  const loads = [];
  tab.linkedBrowser.loadURI = uri => loads.push(uri.spec);
  b.notify("sessionstore-windows-restored");
  assert.deepEqual(loads, [], "checked at adoption: its own site then");

  editPanel(a, "panel-1", "https://new.example/");

  assert.equal(tab.closing, true);
  railButton(b, "panel-1").dispatch("click");
  assert.equal(b.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec, "https://new.example/");
});

test("a panel open in another window on the old site is closed when it is re-homed", () => {
  const { app: a } = mountWithPanels(["https://old.example/"]);
  const b = secondWindow(a);
  railButton(b, "panel-1").dispatch("click");
  const bTab = b.window.gBrowser.selectedTab;

  editPanel(a, "panel-1", "https://new.example/");

  assert.equal(bTab.closing, true);
  assert.notEqual(b.root().getAttribute("open"), "true");
});

test("a home change within the same site leaves the other window's open panel alone", () => {
  const { app: a } = mountWithPanels(["https://mail.example/"]);
  const b = secondWindow(a);
  railButton(b, "panel-1").dispatch("click");
  const bTab = b.window.gBrowser.selectedTab;

  editPanel(a, "panel-1", "https://mail.example/u/1/");

  assert.notEqual(bTab.closing, true);
});

test("a panel re-homed in another window loses the page name this window took from the old site", () => {
  const { app: a } = mountWithPanels(["https://old.example/"]);
  const b = secondWindow(a);
  railButton(b, "panel-1").dispatch("click");
  const bTab = b.window.gBrowser.selectedTab;
  bTab.label = "Inbox - Gmail";
  b.window.gBrowser.tabContainer.dispatch("TabAttrModified", { target: bTab });

  editPanel(a, "panel-1", "https://new.example/");

  b.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
  const input = b.document.querySelector("#sine-web-panels-finder input");
  input.value = "gmail";
  input.dispatch("input");
  assert.equal(b.document.querySelectorAll(".sine-web-panels-finder-panel").length, 0);
});

test("a same-site home change leaves the other window's panel alone even while it is on another site", () => {
  const { app: a } = mountWithPanels(["https://mail.example/"]);
  const b = secondWindow(a);
  railButton(b, "panel-1").dispatch("click");
  const bTab = b.window.gBrowser.selectedTab;
  bTab.linkedBrowser.currentURI.spec = "https://accounts.auth.example/login";

  editPanel(a, "panel-1", "https://mail.example/u/1/");

  assert.notEqual(bTab.closing, true, "mid-login on the provider: the user's business");
  assert.equal(b.root().getAttribute("open"), "true");
});

test("an open finder in this window shows a panel added in another window", () => {
  const { app: a } = mountWithPanels(["https://mail.example/"]);
  const b = secondWindow(a);
  b.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
  const before = b.document.querySelectorAll(".sine-web-panels-finder-panel").length;

  a.prefs.setStringPref(PREFS.items, JSON.stringify([
    { type: "panel", id: "panel-1", url: "https://mail.example/" },
    { type: "panel", id: "panel-9", url: "https://chat.example/" },
  ]));

  assert.equal(b.document.querySelectorAll(".sine-web-panels-finder-panel").length, before + 1);
});

test("a panel deleted in another window is closed here and leaves the rail", () => {
  const { app: a } = mountWithPanels(["https://mail.example/", "https://chat.example/"]);
  const b = secondWindow(a);
  railButton(b, "panel-2").dispatch("click");
  const bTab = b.window.gBrowser.selectedTab;

  railButton(a, "panel-2").dispatch("contextmenu");
  [...a.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === "Delete Web Panel")
    .dispatch("click");

  assert.equal(bTab.closing, true);
  assert.equal(railButton(b, "panel-2"), null);
  assert.notEqual(b.root().getAttribute("open"), "true", "the open panel closes with its tab");
});

test("a panel added in another window appears on this window's rail", () => {
  const { app: a } = mountWithPanels(["https://mail.example/"]);
  const b = secondWindow(a);
  a.prefs.setStringPref(PREFS.items, JSON.stringify([
    { type: "panel", id: "panel-1", url: "https://mail.example/" },
    { type: "panel", id: "panel-9", url: "https://chat.example/" },
  ]));

  railButton(b, "panel-9").dispatch("click");
  assert.equal(b.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec, "https://chat.example/");
});

// --------------------------------------------------------------------------
// Panel URLs are stored in plain text, so userinfo never reaches prefs.
// --------------------------------------------------------------------------

test("a URL with a user and password is saved without them", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);

  editPanel(app, "panel-1", "https://user:hunter2@mail.example/inbox");

  assert.equal(items(app)[0].url, "https://mail.example/inbox");
  assert.equal(prefsAtRest(app).includes("hunter2"), false);
});

test("userinfo stored by older versions is removed at startup", () => {
  const app = mount({
    prefs: {
      [PREFS.items]: JSON.stringify([{ type: "panel", id: "panel-1", url: "https://user:hunter2@mail.example/" }]),
      [URLS_PREF]: JSON.stringify({ "panel-1": "https://user:hunter2@mail.example/thread/7" }),
    },
  });

  assert.equal(prefsAtRest(app).includes("hunter2"), false);
  assert.equal(lastUrls(app)["panel-1"], "https://mail.example/thread/7");
});

test("disabling and re-enabling the mod brings the tabs progress listener back, once", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const listeners = () => app.window.gBrowser.progressListeners.length;
  assert.equal(listeners(), 1);

  app.prefs.setBoolPref(PREFS.enabled, false);
  assert.equal(listeners(), 0);
  app.prefs.setBoolPref(PREFS.enabled, true);
  assert.equal(listeners(), 1, "without it, URL memory and the Escape script re-injection stop");
  app.prefs.setBoolPref(PREFS.enabled, true);
  assert.equal(listeners(), 1, "never twice");
});

test("on builds without Services.search the finder finds the engine through its module", async () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const opened = [];
  app.window.openWebLinkIn = (url, where, params) => opened.push(`${url} ${params.triggeringPrincipal?.kind}`);
  const previousSearch = globalThis.Services.search;
  const previousChromeUtils = globalThis.ChromeUtils;
  delete globalThis.Services.search; // measured: undefined on Zen 1.23b / Gecko 157
  globalThis.ChromeUtils = {
    importESModule: url => {
      assert.equal(url, "moz-src:///toolkit/components/search/SearchService.sys.mjs");
      return {
        SearchService: {
          getDefault: async () => ({ getSubmission: q => ({ uri: { spec: `https://www.google.com/search?q=${encodeURIComponent(q)}` } }) }),
        },
      };
    },
  };
  try {
    app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
    const input = app.document.querySelector("#sine-web-panels-finder input");
    input.value = "zen sine mods";
    input.dispatch("input");
    app.document.getElementById("sine-web-panels-finder").dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened, ["https://www.google.com/search?q=zen%20sine%20mods content"]);
  } finally {
    globalThis.Services.search = previousSearch;
    globalThis.ChromeUtils = previousChromeUtils;
  }
});

test("pin is not offered over Zen's empty New Tab, which Zen will not split", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);
  const split = installSplitView(app);
  ordinary.setAttribute("zen-empty-tab", "");

  railButton(app, "panel-1").dispatch("click");
  const pin = navOf(app).querySelector(".sine-web-panels-nav-pin");

  assert.equal(pin.hidden, true, "a button that cannot work is not shown");
  const tabs = app.window.gBrowser.tabs.length;
  pin.dispatch("click");
  assert.equal(split.calls.length, 0);
  assert.equal(app.window.gBrowser.tabs.length, tabs, "no stray tab is created");
});

test("pin appends to the right of an existing split group until its fourth pane", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);
  const second = app.addTab({ url: "https://second.example/" });
  const third = app.addTab({ url: "https://third.example/" });
  ordinary.splitView = true;
  second.splitView = true;
  third.splitView = true;
  const split = installSplitView(app, { groupTabs: [ordinary, second, third] });

  railButton(app, "panel-1").dispatch("click");
  navOf(app).querySelector(".sine-web-panels-nav-pin").dispatch("click");

  assert.equal(split.calls.length, 1);
  assert.deepEqual(split.group.tabs.slice(0, 3), [ordinary, second, third]);
  assert.equal(split.group.tabs.length, 4, "the new page is appended as the fourth pane");
});

test("pin is unavailable when the parent tab already has four split panes", () => {
  const { app, ordinary } = mountWithPanels(["https://mail.example/"]);
  const second = app.addTab({ url: "https://second.example/" });
  const third = app.addTab({ url: "https://third.example/" });
  const fourth = app.addTab({ url: "https://fourth.example/" });
  for (const tab of [ordinary, second, third, fourth]) {
    tab.splitView = true;
  }
  const split = installSplitView(app, { groupTabs: [ordinary, second, third, fourth] });

  railButton(app, "panel-1").dispatch("click");
  const pin = navOf(app).querySelector(".sine-web-panels-nav-pin");
  assert.equal(pin.hidden, true, "the button is hidden rather than replacing an existing pane");
  pin.dispatch("click");
  assert.equal(split.calls.length, 0, "a stale click cannot create a fifth pane");
});

test("pin leaves the panel open and removes the temporary tab when Zen declines the split", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const split = installSplitView(app, { splitResult: "failure" });

  railButton(app, "panel-1").dispatch("click");
  const tabCountBeforePin = app.window.gBrowser.tabs.length;
  navOf(app).querySelector(".sine-web-panels-nav-pin").dispatch("click");

  assert.equal(split.calls.length, 1);
  assert.equal(app.root().getAttribute("open"), "true", "the panel stays available after a failed native action");
  assert.equal(app.window.gBrowser.tabs.length, tabCountBeforePin, "the unused ordinary tab is rolled back");
});

test("back and forward follow the panel browser's history", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  const calls = [];
  browser.canGoBack = true;
  browser.goBack = () => calls.push("back");
  browser.goForward = () => calls.push("forward");

  const nav = navOf(app);
  nav.querySelector(".sine-web-panels-nav-forward").dispatch("click");
  assert.deepEqual(calls, [], "forward is a no-op with nothing ahead");

  // The buttons re-read the state after every click, so the enabled state
  // catches up with the browser's without a separate event.
  nav.querySelector(".sine-web-panels-nav-back").dispatch("click");
  assert.deepEqual(calls, ["back"]);
  assert.equal(nav.querySelector(".sine-web-panels-nav-back").hidden, false);
});

test("the Backquote shortcut advances panels across keyboard layouts, skips separators, and wraps", () => {
  const app = mount({
    prefs: {
      [PREFS.items]: JSON.stringify([
        { type: "panel", id: "panel-1", url: "https://mail.example/" },
        { type: "separator", id: "separator-1" },
        { type: "panel", id: "panel-2", url: "https://chat.example/" },
      ]),
    },
  });
  app.addTab({ url: "https://plane.example/", select: true });

  app.document.dispatch("keydown", keydown("Backquote", {
    ctrlKey: true,
    altKey: true,
    key: "~",
  }));
  assert.equal(app.root().getAttribute("active"), "panel-1", "none open starts at the first panel");

  app.document.dispatch("keydown", keydown("Backquote", {
    ctrlKey: true,
    altKey: true,
    key: "`",
  }));
  assert.equal(app.root().getAttribute("active"), "panel-2", "the same physical key advances on another layout");

  app.document.dispatch("keydown", keydown("Backquote", {
    ctrlKey: true,
    altKey: true,
    key: "§",
  }));
  assert.equal(app.root().getAttribute("active"), "panel-1", "the last panel wraps to the first");
});

// --------------------------------------------------------------------------
// Windows turns Ctrl+Alt into AltGr on layouts that have AltGr. These are the
// events a Keychron macro sending left Ctrl + left Alt produced on Windows 11
// with US-International (2026-10-05): the modifier keydowns say ControlLeft /
// AltLeft, the digit says ctrlKey=false, altKey=false, AltGraph=true.
// --------------------------------------------------------------------------

const altGraph = name => name === "AltGraph";

function threePanels() {
  const app = mount({
    prefs: {
      [PREFS.items]: JSON.stringify([
        { type: "panel", id: "panel-1", url: "https://mail.example/" },
        { type: "separator", id: "separator-1" },
        { type: "panel", id: "panel-2", url: "https://chat.example/" },
        { type: "panel", id: "panel-3", url: "https://plane.example/" },
      ]),
    },
  });
  app.addTab({ url: "https://news.example/", select: true });
  const active = () => app.root().getAttribute("active");
  const press = (code, modifiers) => app.document.dispatch("keydown", keydown(code, modifiers));
  const release = code => app.document.dispatch("keyup", keydown(code));
  const holdLeftCtrlAlt = () => {
    press("ControlLeft", { key: "Control", ctrlKey: true });
    press("AltLeft", { key: "Alt", ctrlKey: true, altKey: true });
  };
  const altGrKey = (code, key) => {
    let prevented = false;
    app.document.dispatch("keydown", keydown(code, {
      key,
      getModifierState: altGraph,
      preventDefault: () => (prevented = true),
    }));
    return prevented;
  };
  return { app, active, press, release, holdLeftCtrlAlt, altGrKey };
}

test("left Ctrl+Alt reported as AltGr still toggles panel N", () => {
  const { app, active, holdLeftCtrlAlt, altGrKey } = threePanels();

  holdLeftCtrlAlt();
  assert.equal(altGrKey("Digit1", "¡"), true, "the key is taken, not typed");
  assert.equal(active(), "panel-1");
  altGrKey("Digit1", "¡");
  assert.equal(app.root().getAttribute("open"), null, "the same shortcut closes it again");
});

test("the real AltGr key keeps typing: no panel, no stolen character", () => {
  const { active, press, altGrKey } = threePanels();

  // Windows sends a fake left Ctrl with the right Alt for AltGr.
  press("ControlLeft", { key: "Control", ctrlKey: true });
  press("AltRight", { key: "AltGraph", getModifierState: altGraph });
  assert.equal(altGrKey("KeyQ", "ä"), false, "ä must reach the page");
  assert.equal(altGrKey("Digit1", "¡"), false);
  assert.equal(active(), null);
});

test("released modifiers do not linger", () => {
  const { active, release, holdLeftCtrlAlt, altGrKey } = threePanels();

  holdLeftCtrlAlt();
  release("ControlLeft");
  release("AltLeft");
  altGrKey("Digit1", "¡");
  assert.equal(active(), null, "keyup forgets them");
});

test("Ctrl+Alt held through several shortcuts keeps working across focus churn", () => {
  const { app, active, holdLeftCtrlAlt, altGrKey } = threePanels();

  holdLeftCtrlAlt();
  altGrKey("Digit1", "¡");
  assert.equal(active(), "panel-1");
  // Measured: toggling a panel fires a window blur+focus pair mid-chord.
  app.document.dispatch("blur", {});
  app.document.dispatch("focus", {});
  altGrKey("Digit2", "²");
  assert.equal(active(), "panel-2", "the second key of the held chord still counts");
  altGrKey("KeyW", "å");
  assert.equal(active(), "panel-3");
});

test("a stale left Alt (keyup lost to another window) never turns AltGr typing into a shortcut", () => {
  const { active, press, holdLeftCtrlAlt, altGrKey } = threePanels();

  holdLeftCtrlAlt(); // released elsewhere: no keyup ever arrives
  press("AltRight", { key: "AltGraph", getModifierState: altGraph });
  assert.equal(altGrKey("KeyQ", "ä"), false, "ä is typed");
  assert.equal(active(), null);
});

test("Ctrl+Alt+W steps to the next panel and Ctrl+Alt+Q to the previous, wrapping, separators skipped", () => {
  const { active, press } = threePanels();
  const ctrlAlt = { ctrlKey: true, altKey: true };

  press("KeyW", ctrlAlt);
  assert.equal(active(), "panel-1", "none open: next starts at the first");
  press("KeyW", ctrlAlt);
  assert.equal(active(), "panel-2", "the separator is skipped");
  press("KeyW", ctrlAlt);
  press("KeyW", ctrlAlt);
  assert.equal(active(), "panel-1", "the last wraps to the first");
  press("KeyQ", ctrlAlt);
  assert.equal(active(), "panel-3", "previous wraps from the first to the last");
  press("KeyQ", ctrlAlt);
  assert.equal(active(), "panel-2");
});

test("Ctrl+Alt+Q with no panel open starts at the last one", () => {
  const { active, press } = threePanels();

  press("KeyQ", { ctrlKey: true, altKey: true });
  assert.equal(active(), "panel-3");
});

test("Q and W through AltGr from left Ctrl+Alt cycle too", () => {
  const { active, holdLeftCtrlAlt, altGrKey } = threePanels();

  holdLeftCtrlAlt();
  altGrKey("KeyW", "å");
  assert.equal(active(), "panel-1");
  altGrKey("KeyQ", "ä");
  assert.equal(active(), "panel-3");
});

test("home reloads the panel's configured URL and forgets where it drifted to", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  app.prefs.setStringPref("sine.web-panels.last-urls", JSON.stringify({ "panel-1": "https://mail.example/thread/7" }));
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  const loads = [];
  browser.loadURI = uri => loads.push(uri.spec);

  navOf(app).querySelector(".sine-web-panels-nav-home").dispatch("click");

  assert.deepEqual(loads, ["https://mail.example/"]);
  assert.equal(JSON.parse(app.prefs.getStringPref("sine.web-panels.last-urls"))["panel-1"], undefined);
});

test("home hides history controls while it resets the panel", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.canGoBack = true;
  browser.canGoForward = true;
  browser.loadURI = () => {};

  navOf(app).querySelector(".sine-web-panels-nav-home").dispatch("click");

  assert.equal(navOf(app).querySelector(".sine-web-panels-nav-back").hidden, true);
  assert.equal(navOf(app).querySelector(".sine-web-panels-nav-forward").hidden, true);
});

// A remote <browser> never fires `load` in the parent, so the reset has to
// be driven by the tabs progress listener, the way Zen delivers it.
const STATE_STOP_WINDOW = 0x10 | 0x80000;

function progress(app, browser) {
  const listeners = app.window.gBrowser.progressListeners;
  return {
    commit({ isTopLevel = true } = {}) {
      listeners.forEach(l => l.onLocationChange?.(browser, { isTopLevel }, null, browser.currentURI, 0));
    },
    stop() {
      listeners.forEach(l => l.onStateChange?.(browser, { isTopLevel: true }, null, STATE_STOP_WINDOW, 0));
    },
  };
}

test("history controls come back once the user navigates away from the reset page", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.canGoBack = true;
  browser.canGoForward = false;
  browser.loadURI = () => {};
  const back = () => navOf(app).querySelector(".sine-web-panels-nav-back");
  const wire = progress(app, browser);

  navOf(app).querySelector(".sine-web-panels-nav-home").dispatch("click");
  wire.commit();
  wire.stop();
  assert.equal(back().hidden, true, "still hidden on the freshly reset page");

  wire.commit({ isTopLevel: false });
  assert.equal(back().hidden, true, "an iframe loading inside the reset page is not the user navigating");

  wire.commit();
  assert.equal(back().hidden, false, "the next navigation brings Back back");
});

test("a stop from the request Home aborted does not end the reset early", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.canGoBack = true;
  browser.loadURI = () => {};
  const back = () => navOf(app).querySelector(".sine-web-panels-nav-back");
  const wire = progress(app, browser);

  navOf(app).querySelector(".sine-web-panels-nav-home").dispatch("click");
  wire.stop();
  wire.commit();
  assert.equal(back().hidden, true, "the reset page itself committing must not reveal Back");
});

test("reload refreshes the page the panel is on, without resetting it", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  app.prefs.setStringPref("sine.web-panels.last-urls", JSON.stringify({ "panel-1": "https://mail.example/thread/7" }));
  railButton(app, "panel-1").dispatch("click");

  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  let reloads = 0;
  browser.reload = () => (reloads += 1);
  browser.loadURI = () => assert.fail("reload must not navigate");

  navOf(app).querySelector(".sine-web-panels-nav-reload").dispatch("click");

  assert.equal(reloads, 1);
  assert.equal(
    JSON.parse(app.prefs.getStringPref("sine.web-panels.last-urls"))["panel-1"],
    "https://mail.example/thread/7",
    "where the panel was is kept"
  );
});

// --------------------------------------------------------------------------
// Escape typed into a panel's page belongs to the page first: Gmail's
// attachment preview closes on it. Chrome sees the key before the page does,
// so the panel waits for the escape frame script's verdict.
// --------------------------------------------------------------------------

const ESCAPE_MESSAGE = "SineWebPanels:Escape";

function openPanelWithPage(urls = ["https://mail.example/"]) {
  const { app } = mountWithPanels(urls);
  railButton(app, "panel-1").dispatch("click");
  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  const isOpen = () => app.root().getAttribute("open") === "true";
  const escapeInPage = () => app.document.dispatch("keydown", { key: "Escape", target: browser });
  const verdict = consumed =>
    app.window.messageManager.deliver(ESCAPE_MESSAGE, browser, { consumed });
  return { app, browser, isOpen, escapeInPage, verdict };
}

test("Escape that closes the page's own preview leaves the panel open; the next one closes it", () => {
  const { isOpen, escapeInPage, verdict } = openPanelWithPage();

  escapeInPage();
  assert.equal(isOpen(), true, "chrome must not act before the page has answered");
  verdict(true);
  assert.equal(isOpen(), true, "the page used Escape to close its preview");

  escapeInPage();
  verdict(false);
  assert.equal(isOpen(), false, "nothing left in the page to close: the panel goes");
});

test("only a strict consumed === true from the page keeps the panel open", () => {
  const { app, browser, isOpen, escapeInPage } = openPanelWithPage();

  escapeInPage();
  app.window.messageManager.deliver(ESCAPE_MESSAGE, browser, { consumed: "yes" });
  assert.equal(isOpen(), false, "a content process does not get to be vague");
});

test("with no answer from the page the panel still closes, after the bounded wait", () => {
  const { app, isOpen, escapeInPage } = openPanelWithPage();

  escapeInPage();
  app.advance(399);
  assert.equal(isOpen(), true, "still waiting for the page");
  app.advance(1);
  assert.equal(isOpen(), false, "a page without the frame script behaves as before");
});

test("a late verdict after the timeout changes nothing", () => {
  const { app, isOpen, escapeInPage, verdict } = openPanelWithPage();

  escapeInPage();
  app.advance(400);
  assert.equal(isOpen(), false);
  app.advance(100);
  // Reopening must not be closed by the stale answer to the old key.
  railButton(app, "panel-1").dispatch("click");
  assert.equal(isOpen(), true);
  verdict(false);
  assert.equal(isOpen(), true);
});

test("Escape with focus in chrome closes the panel at once, without waiting", () => {
  const { app, isOpen } = openPanelWithPage();

  app.document.dispatch("keydown", { key: "Escape", target: app.root() });
  assert.equal(isOpen(), false);
});

test("a verdict from another browser is ignored", () => {
  const { app, isOpen, escapeInPage } = openPanelWithPage();
  const other = app.addTab({ url: "https://other.example/" }).linkedBrowser;

  escapeInPage();
  app.window.messageManager.deliver(ESCAPE_MESSAGE, other, { consumed: false });
  assert.equal(isOpen(), true, "only the open panel's page decides");
});

test("switching panels drops a pending Escape", () => {
  const { app, isOpen, escapeInPage } = openPanelWithPage(["https://mail.example/", "https://plane.example/"]);

  escapeInPage();
  railButton(app, "panel-2").dispatch("click");
  app.advance(400);
  assert.equal(isOpen(), true, "the timer of the old panel's Escape must not close the new one");
});

test("the escape frame script goes into panel browsers only, once per frame loader", () => {
  const { app, browser, escapeInPage } = openPanelWithPage();
  const scripts = () => browser.messageManager.frameScripts.filter(url => url.endsWith("web-panels-escape-frame.js")).length;

  assert.equal(scripts(), 1, "loaded when the panel opens");
  railButton(app, "panel-1").dispatch("click");
  app.advance(100);
  railButton(app, "panel-1").dispatch("click");
  assert.equal(scripts(), 1, "reopening on the same frame loader does not load it twice");

  // A cross-process navigation gives the browser a new frame loader.
  browser.frameLoader = {};
  progress(app, browser).commit();
  assert.equal(scripts(), 2, "the new process gets the script on its first commit");

  const ordinary = app.window.gBrowser.tabs.find(tab => !tab.getAttribute("sine-web-panel-id"));
  assert.equal(ordinary.linkedBrowser.messageManager.frameScripts.length, 0, "ordinary tabs never get it");
  escapeInPage();
});

// --------------------------------------------------------------------------
// Add is one field and one click; the name lives in Edit.
// --------------------------------------------------------------------------

function editorOf(app) {
  const editor = app.document.getElementById("sine-web-panels-editor");
  return {
    editor,
    url: editor.querySelector("#sine-web-panels-url-input"),
    name: editor.querySelector("#sine-web-panels-name-input"),
    submit: editor.querySelector("#sine-web-panels-editor-submit"),
    form: editor.querySelector("#sine-web-panels-editor-content"),
  };
}

function items(app) {
  return JSON.parse(app.prefs.getStringPref("sine.web-panels.items"));
}

test("Add asks for the URL and nothing else", () => {
  const app = mount();
  app.addTab({ url: "https://calendar.example/", select: true });

  app.el("add-button").dispatch("click");

  const { editor, url, name, submit } = editorOf(app);
  assert.equal(editor.hidden, false);
  assert.equal(editor.getAttribute("mode"), "add");
  assert.equal(name.hidden, true, "no name field on Add");
  assert.equal(submit.textContent, "Add");
  assert.equal(url.value, "https://calendar.example/", "prefilled from the current tab");
});

test("a panel added from the popup carries no name, even after an Edit left one behind", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const { editor, url, name, form } = editorOf(app);

  railButton(app, "panel-1").dispatch("contextmenu");
  const edit = [...app.document.querySelectorAll(".sine-web-panels-menu-item")].find(
    button => button.textContent === "Edit Web Panel"
  );
  edit.dispatch("click");
  name.value = "Work";
  form.dispatch("submit");

  app.el("add-button").dispatch("click");
  url.value = "https://calendar.example/";
  form.dispatch("submit");

  const added = items(app).find(item => item.url === "https://calendar.example/");
  assert.ok(added, "the panel was added");
  assert.equal(added.name, undefined);
  assert.equal(editor.hidden, true, "the popup closed");
});

test("Edit shows the URL and the name together, and saves both", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);

  railButton(app, "panel-1").dispatch("contextmenu");
  const edit = [...app.document.querySelectorAll(".sine-web-panels-menu-item")].find(
    button => button.textContent === "Edit Web Panel"
  );
  assert.ok(edit, "the context menu offers Edit");
  edit.dispatch("click");

  const { editor, url, name, submit, form } = editorOf(app);
  assert.equal(editor.getAttribute("mode"), "edit");
  assert.equal(name.hidden, false, "the name field is there");
  assert.equal(url.value, "https://mail.example/");
  assert.equal(submit.textContent, "Save");

  name.value = "Personal";
  url.value = "https://mail.example/u/1/";
  form.dispatch("submit");

  const [saved] = items(app);
  assert.equal(saved.name, "Personal");
  assert.equal(saved.url, "https://mail.example/u/1/");
});

// --------------------------------------------------------------------------
// Private windows. Where a panel went in one is remembered in that window's
// memory, not in prefs, and what normal windows remembered is not used there.
// Saving a panel is different: asked for, it goes to the shared list.
// --------------------------------------------------------------------------

const MAIL_PREFS = {
  [PREFS.items]: JSON.stringify([{ type: "panel", id: "panel-1", url: "https://mail.example/" }]),
};

function windowOn(options) {
  const app = mount(options);
  app.addTab({ url: "https://plane.example/", select: true });
  return app;
}

// Opens the panel (it must be closed) and returns the address it opened on.
function openMail(app) {
  railButton(app, "panel-1").dispatch("click");
  return app.window.gBrowser.selectedTab.linkedBrowser.currentURI.spec;
}

function browseTo(app, spec) {
  const browser = app.window.gBrowser.selectedTab.linkedBrowser;
  browser.currentURI.spec = spec;
  progress(app, browser).commit();
}

function menuItem(app, label) {
  railButton(app, "panel-1").dispatch("contextmenu");
  [...app.document.querySelectorAll(".sine-web-panels-menu-item")]
    .find(button => button.textContent === label)
    .dispatch("click");
}

test("browsing in a private window's panel writes no address to prefs, and a normal window does not open there", () => {
  const normal = windowOn({ prefs: MAIL_PREFS });
  const secret = windowOn({ sharedPrefs: normal.prefs, privateWindow: true });
  openMail(secret);
  browseTo(secret, "https://mail.example/secret/thread");

  assert.equal(prefsAtRest(normal).includes("secret"), false);
  assert.equal(openMail(normal), "https://mail.example/");
});

test("a private window does not open a panel where a normal window left it", () => {
  const normal = windowOn({ prefs: MAIL_PREFS });
  openMail(normal);
  browseTo(normal, "https://mail.example/inbox");
  assert.deepEqual(lastUrls(normal), { "panel-1": "https://mail.example/inbox" }, "normal windows still remember");

  const secret = windowOn({ sharedPrefs: normal.prefs, privateWindow: true });
  assert.equal(openMail(secret), "https://mail.example/");
});

test("a private window remembers in memory: unloading the panel keeps its place, Home and a new window drop it", () => {
  const stored = { ...MAIL_PREFS, [URLS_PREF]: JSON.stringify({ "panel-1": "https://mail.example/inbox" }) };
  const secret = windowOn({ prefs: stored, privateWindow: true });
  openMail(secret);
  browseTo(secret, "https://mail.example/secret");
  menuItem(secret, "Unload Web Panel");
  assert.equal(openMail(secret), "https://mail.example/secret");

  secret.window.gBrowser.selectedTab.linkedBrowser.loadURI = () => {};
  menuItem(secret, "Home (reset)");
  menuItem(secret, "Unload Web Panel");
  assert.equal(openMail(secret), "https://mail.example/");

  browseTo(secret, "https://mail.example/secret");
  assert.equal(openMail(windowOn({ sharedPrefs: secret.prefs, privateWindow: true })), "https://mail.example/");
  assert.deepEqual(lastUrls(secret), { "panel-1": "https://mail.example/inbox" }, "the stored entry is untouched");
});

test("a private window's startup leaves the remembered URLs in prefs as they are", () => {
  const raw = JSON.stringify({ "panel-1": "https://mail.example/inbox", "panel-gone": "https://old.example/x" });
  const secret = windowOn({ prefs: { ...MAIL_PREFS, [URLS_PREF]: raw }, privateWindow: true });

  assert.equal(secret.prefs.getStringPref(URLS_PREF), raw);
});

test("without PrivateBrowsingUtils nothing is remembered on disk", () => {
  const app = windowOn({ prefs: MAIL_PREFS, prepare: window => delete window.PrivateBrowsingUtils });
  openMail(app);
  browseTo(app, "https://mail.example/inbox");

  assert.deepEqual(lastUrls(app), {});
});

test("a page title seen in a private window stays in that window", () => {
  const normal = windowOn({ prefs: MAIL_PREFS });
  const secret = windowOn({ sharedPrefs: normal.prefs, privateWindow: true });
  openMail(secret);
  const tab = secret.window.gBrowser.selectedTab;
  tab.label = "(3) Secret - Gmail";
  tab.setAttribute("label", tab.label);
  secret.window.gBrowser.tabContainer.dispatch("TabAttrModified", { target: tab });

  assert.equal(prefsAtRest(normal).includes("Gmail"), false);
  assert.equal(railButton(secret, "panel-1").getAttribute("unread-count"), "3");
  assert.equal(railButton(normal, "panel-1").getAttribute("unread-count"), null);
  assert.equal(railButton(normal, "panel-1").title, "mail.example");
});

const TWO_PANELS = {
  [PREFS.items]: JSON.stringify([
    { type: "panel", id: "panel-1", url: "https://mail.example/" },
    { type: "panel", id: "panel-2", url: "https://chat.example/" },
  ]),
};

test("a panel list that is invalid for a moment does not erase the remembered URLs", () => {
  const app = windowOn({ prefs: TWO_PANELS });
  openMail(app);
  browseTo(app, "https://mail.example/inbox");

  for (const broken of ["[{bad", "[]"]) {
    app.prefs.setStringPref(PREFS.items, broken);
    app.prefs.setStringPref(PREFS.items, TWO_PANELS[PREFS.items]);
    assert.deepEqual(lastUrls(app), { "panel-1": "https://mail.example/inbox" }, broken);
  }
});

test("deleting one of several panels in a private window clears its remembered URL if a normal window is open", () => {
  const normal = windowOn({ prefs: TWO_PANELS });
  openMail(normal);
  browseTo(normal, "https://mail.example/inbox");
  const secret = windowOn({ sharedPrefs: normal.prefs, privateWindow: true });

  menuItem(secret, "Delete Web Panel");

  assert.deepEqual(lastUrls(normal), {});
});

test("Set current page as home in a private window saves that page, being asked to", () => {
  const secret = windowOn({ prefs: MAIL_PREFS, privateWindow: true });
  openMail(secret);
  browseTo(secret, "https://mail.example/u/1/");

  menuItem(secret, "Set current page as home");

  assert.equal(items(secret)[0].url, "https://mail.example/u/1/");
  assert.deepEqual(lastUrls(secret), {});
});

// --------------------------------------------------------------------------
// The finder's "Open …" / "Search for …" row.
// --------------------------------------------------------------------------

// Types into the finder, presses Enter; resolves to the row's label, what was
// opened (as "where url private-id") and what each search engine was sent.
async function finderEnter(app, text) {
  const opened = [];
  const sent = [];
  app.window.openWebLinkIn = (url, where, { triggeringPrincipal }) =>
    opened.push(`${where} ${url} ${triggeringPrincipal.originAttributes.privateBrowsingId ?? 0}`);
  const engine = name => async () => ({
    getSubmission: query => {
      sent.push(`${name}: ${query}`);
      return { uri: { spec: "https://search.example/" } };
    },
  });
  const previous = globalThis.Services.search;
  globalThis.Services.search = { getDefault: engine("default"), getDefaultPrivate: engine("private") };
  try {
    app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
    const input = app.document.querySelector("#sine-web-panels-finder input");
    input.value = text;
    input.dispatch("input");
    const label = app.document.querySelector(".sine-web-panels-finder-open .sine-web-panels-finder-label").textContent;
    app.document.getElementById("sine-web-panels-finder").dispatch("keydown", { key: "Enter" });
    await new Promise(resolve => setImmediate(resolve));
    return { label, opened, sent };
  } finally {
    globalThis.Services.search = previous;
  }
}

test("localhost:port and http://host:port typed in the finder open; the search engine gets neither", async () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  for (const [text, url] of [
    ["localhost:8080/admin", "http://localhost:8080/admin"],
    ["http://intranet:8443", "http://intranet:8443/"],
  ]) {
    assert.deepEqual(await finderEnter(app, text), { label: `Open ${text}`, opened: [`tab ${url} 0`], sent: [] });
  }
});

test("a sign-in is neither opened nor searched, and the row says so", async () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  for (const text of ["user:hunter2@box.example", "https://user:hunter2@box.example/", "bob: hunter2", "ftp://bob@example.com:hunter2@ftp.host/", "bob@example.com:hunter2@bad host", "user:hunter2@bad host", "user:hun ter2@box.example", "ftp://user:hunter2@box.example/", "bob@example.com:hunter2", "bob@example.com:12345", "user:hunter2", "https://user:hunter2", "user:P@ssw0rd", "bob@example.com hunter2", "CORP\\bob:hunter2@box.example"]) {
    const { label, opened, sent } = await finderEnter(app, text);
    assert.deepEqual([opened, sent], [[], []], text);
    assert.match(label, /^Not opened or searched/);
  }
});

test("a name with a port is neither opened nor searched, and the row says how to open it", async () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  assert.deepEqual(await finderEnter(app, "user:12345"), {
    label: "Not opened: for an address, type http://user:12345",
    opened: [],
    sent: [],
  });
  assert.deepEqual(await finderEnter(app, "first.last:12345"), {
    label: "Not opened: for an address, type http://first.last:12345",
    opened: [],
    sent: [],
  });
});

test("the finder opens, labels and searches what was typed, capitals included", async () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  assert.deepEqual(await finderEnter(app, "  localhost:8080/Admin?Id=Ab "), {
    label: "Open localhost:8080/Admin?Id=Ab",
    opened: ["tab http://localhost:8080/Admin?Id=Ab 0"],
    sent: [],
  });
  const search = await finderEnter(app, "Who Is Ada");
  assert.deepEqual([search.label, search.sent], ["Search for “Who Is Ada”", ["default: Who Is Ada"]]);
});

test("the finder still matches panels whatever the case", () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  app.document.dispatch("keydown", keydown("KeyP", { ctrlKey: true, altKey: true }));
  const input = app.document.querySelector("#sine-web-panels-finder input");
  input.value = "MAIL.Example";
  input.dispatch("input");
  assert.equal(app.document.querySelectorAll(".sine-web-panels-finder-panel").length, 1);
});

test("ordinary text with a colon is still a search", async () => {
  const app = windowOn({ prefs: MAIL_PREFS });
  for (const text of ["note: buy milk", "error: foo", "javascript:1", "site:medium.com/@bob"]) {
    const { label, sent } = await finderEnter(app, text);
    assert.deepEqual(sent, [`default: ${text}`]);
    assert.equal(label, `Search for “${text}”`);
  }
});

test("the finder in a private window asks the private engine, and its own window to open the result as private", async () => {
  const normal = windowOn({ prefs: MAIL_PREFS });
  const secret = windowOn({ sharedPrefs: normal.prefs, privateWindow: true });
  normal.window.openWebLinkIn = () => assert.fail("opened through the normal window");

  const { opened, sent } = await finderEnter(secret, "buy milk");
  assert.deepEqual(sent, ["private: buy milk"]);
  assert.deepEqual(opened, ["tab https://search.example/ 1"]);
});

test("a panel saved from user:password@host is stored without the sign-in", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);

  editPanel(app, "panel-1", "user:hunter2@box.example/x");

  assert.equal(items(app)[0].url, "https://box.example/x");
  assert.equal(prefsAtRest(app).includes("hunter2"), false);
});

test("a rail icon that fails never asks the panel's site for one", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const icon = railButton(app, "panel-1").querySelector(".sine-web-panels-favicon");
  const sources = [icon.src];
  for (let i = 0; i < 3; i += 1) {
    icon.dispatch("error");
    sources.push(icon.src ?? "");
  }
  assert.equal(sources.some(src => /^https?:/.test(src)), false, sources.join(" "));
  assert.equal(icon.getAttribute("fallback"), "true");
});

test("a tab icon that fails gives way to the icon Firefox has stored", () => {
  const { app } = mountWithPanels(["https://mail.example/"]);
  const id = "panel-1";
  railButton(app, id).dispatch("click");
  app.window.gBrowser.selectedTab.setAttribute("image", "data:image/png;base64,broken");
  app.window.gBrowser.tabContainer.dispatch("TabAttrModified", {
    target: app.window.gBrowser.selectedTab,
    detail: { changed: ["image"] },
  });
  const icon = railButton(app, id).querySelector(".sine-web-panels-favicon");
  assert.equal(icon.src, "data:image/png;base64,broken");
  icon.dispatch("error");
  assert.equal(icon.src, "page-icon:https://mail.example/");
  icon.dispatch("error");
  assert.equal(icon.getAttribute("fallback"), "true");
});
