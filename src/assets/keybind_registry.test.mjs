// Registry tests for keybind_registry.js: parser, matcher, conflict
// identity and legacy-key migration. The module is a classic script, so
// each case boots it in a fresh vm context.
import { describe, it } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REGISTRY_PATH = fileURLToPath(new URL("./desktop/app_js/keybind_registry.js", import.meta.url));
const registrySource = readFileSync(REGISTRY_PATH, "utf8");
const registryScript = new vm.Script(registrySource, { filename: REGISTRY_PATH });

function boot() {
  const ctx = vm.createContext({
    navigator: { platform: "MacIntel" },
    window: null,
    globalThis: null,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  registryScript.runInContext(ctx);
  return { ctx, registry: ctx.window.HerdrKeybindRegistry };
}

// vm objects come from another realm, so deepEqual on plain fields, not
// prototype identity.
function fieldsEqual(actual, expected, message) {
  for (const key of Object.keys(expected)) {
    deepEqual(actual[key], expected[key], `${message} (${key})`);
  }
  deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${message} (key set)`);
}

function keyEvent(overrides = {}) {
  return Object.assign(
    {
      key: "",
      code: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    },
    overrides,
  );
}

describe("parseKeybinding", () => {
  it("parses modifiers, aliases and simple keys", () => {
    const { registry } = boot();
    fieldsEqual(registry.parseKeybinding("Ctrl+Shift+KeyX"), { mod: false, meta: false, control: true, alt: false, shift: true, key: "X" }, "Ctrl+Shift+KeyX");
    fieldsEqual(registry.parseKeybinding("Ctrl+Shift+S"), { mod: false, meta: false, control: true, alt: false, shift: true, key: "S" }, "Ctrl+Shift+S");
    fieldsEqual(registry.parseKeybinding("Mod+/"), { mod: true, meta: false, control: false, alt: false, shift: false, key: "Slash" }, "Mod+/");
    fieldsEqual(registry.parseKeybinding("Cmd+K"), { mod: false, meta: true, control: false, alt: false, shift: false, key: "K" }, "Cmd+K");
    fieldsEqual(registry.parseKeybinding("Alt+Return"), { mod: false, meta: false, control: false, alt: true, shift: false, key: "Enter" }, "Alt+Return");
    fieldsEqual(registry.parseKeybinding("Shift+Slash"), { mod: false, meta: false, control: false, alt: false, shift: true, key: "Slash" }, "Shift+Slash");
    fieldsEqual(registry.parseKeybinding("F13"), { mod: false, meta: false, control: false, alt: false, shift: false, key: "F13" }, "F13");
    fieldsEqual(registry.parseKeybinding("Digit1"), { mod: false, meta: false, control: false, alt: false, shift: false, key: "1" }, "Digit1");
  });

  it("rejects malformed bindings", () => {
    const { registry } = boot();
    equal(registry.parseKeybinding(""), null);
    equal(registry.parseKeybinding("Ctrl"), null);
    equal(registry.parseKeybinding("Ctrl+KeyX+KeyY"), null);
    equal(registry.parseKeybinding("Nope+Nope"), null);
    equal(registry.parseKeybinding(null), null);
  });

  it("keeps a trailing plus as the Plus key", () => {
    const { registry } = boot();
    equal(registry.parseKeybinding("Ctrl++").key, "Plus");
    equal(registry.parseKeybinding("Ctrl+Plus").key, "Plus");
  });
});

describe("matchBinding", () => {
  it("matches legacy herdr chord strings against keyboard events", () => {
    const { registry } = boot();
    ok(registry.matchBinding(registry.parseKeybinding("KeyS"), keyEvent({ key: "s", code: "KeyS" })));
    ok(registry.matchBinding(registry.parseKeybinding("Shift+KeyA"), keyEvent({ key: "A", code: "KeyA", shiftKey: true })));
    ok(registry.matchBinding(registry.parseKeybinding("Slash"), keyEvent({ key: "/", code: "Slash" })));
    ok(registry.matchBinding(registry.parseKeybinding("Shift+Slash"), keyEvent({ key: "?", code: "Slash", shiftKey: true })));
    ok(!registry.matchBinding(registry.parseKeybinding("KeyS"), keyEvent({ key: "a", code: "KeyA" })));
    ok(!registry.matchBinding(registry.parseKeybinding("Shift+KeyA"), keyEvent({ key: "a", code: "KeyA" })));
  });

  it("resolves Mod to Meta on mac and Ctrl elsewhere", () => {
    const { registry } = boot();
    const parsed = registry.parseKeybinding("Mod+S");
    ok(registry.matchBinding(parsed, keyEvent({ key: "s", code: "KeyS", metaKey: true }), true));
    ok(registry.matchBinding(parsed, keyEvent({ key: "s", code: "KeyS", ctrlKey: true }), false));
    ok(!registry.matchBinding(parsed, keyEvent({ key: "s", code: "KeyS", ctrlKey: true }), true));
    ok(!registry.matchBinding(parsed, keyEvent({ key: "s", code: "KeyS", metaKey: true }), false));
  });

  it("requires exact modifier state", () => {
    const { registry } = boot();
    const parsed = registry.parseKeybinding("Ctrl+K");
    ok(registry.matchBinding(parsed, keyEvent({ key: "k", code: "KeyK", ctrlKey: true })));
    ok(!registry.matchBinding(parsed, keyEvent({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true })));
    ok(!registry.matchBinding(parsed, keyEvent({ key: "k", code: "KeyK" })));
    ok(!registry.matchBinding(parsed, keyEvent({ key: "k", code: "KeyK", metaKey: true })));
  });

  it("falls back to the physical code when the layout composes the key", () => {
    const { registry } = boot();
    ok(registry.matchBinding(registry.parseKeybinding("Alt+S"), keyEvent({ key: "\u0292", code: "KeyS", altKey: true }), true));
    ok(registry.matchBinding(registry.parseKeybinding("Alt+Slash"), keyEvent({ key: "\u00a1", code: "Slash", altKey: true }), true));
  });
});

describe("conflict identity", () => {
  it("collapses spelling variants to one identity", () => {
    const { registry } = boot();
    equal(registry.identityForBinding("Mod+S", false), registry.identityForBinding("Ctrl+S", false));
    equal(registry.identityForBinding("Mod+S", true), registry.identityForBinding("Cmd+S", true));
    equal(registry.identityForBinding("Ctrl+Shift+KeyX", false), registry.identityForBinding("Ctrl+Shift+X", false));
    equal(registry.identityForBinding("Digit1", false), registry.identityForBinding("1", false));
    ok(registry.identityForBinding("Ctrl+S", false) !== registry.identityForBinding("Alt+S", false), "different modifiers differ");
  });

  it("treats Plus and Underscore as shift-agnostic", () => {
    const { registry } = boot();
    equal(
      registry.keybindingConflictIdentity(registry.parseKeybinding("Ctrl+Plus"), false),
      registry.keybindingConflictIdentity(registry.parseKeybinding("Ctrl+Shift+Plus"), false),
    );
  });

  it("finds gate-overlapping collisions only", () => {
    const { registry } = boot();
    const bindings = { "webui:search": "Slash", "git:help": "Slash", "files:filter": "Slash" };
    // webui and git chords answer the same armed prefix window, so they
    // can collide; the file browser key is bare and pane-scoped, so it
    // never shares a keydown with the prefix groups.
    const together = (a, b) => !a.startsWith("files") && !b.startsWith("files");
    const conflicts = registry.findIdentityConflicts(bindings, together);
    equal(conflicts.length, 1);
    ok(conflicts[0].identity.includes("Slash"));
    const none = registry.findIdentityConflicts({ a: "KeyS", b: "KeyA" }, () => true);
    equal(none.length, 0);
  });
});

describe("legacy migration", () => {
  it("translates the three scope maps into one flat id map", () => {
    const { registry } = boot();
    const flat = registry.legacyKeybindsToMap({
      webuiShortcuts: { search: "Slash", settings: "KeyS" },
      gitShortcuts: { commit: "Digit2" },
      fileBrowserShortcuts: { filter: "Slash" },
    });
    deepEqual(JSON.parse(JSON.stringify(flat)), {
      "webui:search": "Slash",
      "webui:settings": "KeyS",
      "git:commit": "Digit2",
      "files:filter": "Slash",
    });
    equal(registry.commandIdFor("gitShortcuts", "log"), "git:log");
    equal(registry.commandIdFor("nope", "log"), null);
  });

  it("builds the effective map from defaults, stored keybinds and legacy scopes", () => {
    const { registry } = boot();
    const defaults = { "webui:search": "Slash", "webui:settings": "KeyS", "git:commit": "Digit2" };
    deepEqual(JSON.parse(JSON.stringify(registry.keybindsFromOptions(null, defaults))), JSON.parse(JSON.stringify(defaults)));
    equal(registry.keybindsFromOptions({ keybinds: { "webui:settings": "F9" } }, defaults)["webui:settings"], "F9");
    equal(
      registry.keybindsFromOptions({ webuiShortcuts: { settings: "F9" } }, defaults)["webui:settings"],
      "F9",
      "legacy scope entries still migrate",
    );
    equal(
      registry.keybindsFromOptions({ keybinds: { "webui:settings": "F9" }, webuiShortcuts: { settings: "KeyK" } }, defaults)["webui:settings"],
      "F9",
      "the flat map wins over the legacy scope",
    );
    equal(
      registry.keybindsFromOptions({ webuiShortcuts: { unknownAction: "KeyQ" } }, defaults)["webui:unknownAction"],
      undefined,
      "unknown ids are dropped",
    );
  });
});

describe("single window keydown dispatch", () => {
  function bootWithWindow() {
    const listeners = new Map();
    const ctx = vm.createContext({
      navigator: { platform: "MacIntel" },
      window: null,
      globalThis: null,
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
    });
    ctx.window = ctx;
    ctx.globalThis = ctx;
    registryScript.runInContext(ctx);
    return { registry: ctx.window.HerdrKeybindRegistry, listeners };
  }

  it("installs exactly one window keydown listener across registrations", () => {
    const { registry, listeners } = bootWithWindow();
    registry.addWindowKeydownListener(() => false);
    registry.addWindowKeydownListener(() => false);
    registry.addWindowKeydownListener(() => false);
    equal((listeners.get("keydown") || []).length, 1, "one window keydown listener no matter how many dispatchers register");
  });

  it("dispatches in registration order and stops at the first consumer", () => {
    const { registry, listeners } = bootWithWindow();
    const calls = [];
    registry.addWindowKeydownListener(() => { calls.push("a"); return false; });
    registry.addWindowKeydownListener(() => { calls.push("b"); return true; });
    registry.addWindowKeydownListener(() => { calls.push("c"); return false; });
    const handled = listeners.get("keydown")[0]({});
    ok(handled, "the dispatch reports consumption");
    deepEqual(calls, ["a", "b"], "entries after the consumer never run");
  });

  it("keeps walking past handlers that return false or throw", () => {
    const { registry, listeners } = bootWithWindow();
    const calls = [];
    registry.addWindowKeydownListener(() => { throw new Error("boom"); });
    registry.addWindowKeydownListener(() => { calls.push("b"); return false; });
    registry.addWindowKeydownListener(() => { calls.push("c"); return true; });
    const handled = listeners.get("keydown")[0]({});
    ok(handled, "the throwing entry does not consume the event");
    deepEqual(calls, ["b", "c"]);
  });

  it("removes an entry through the returned unsubscribe", () => {
    const { registry, listeners } = bootWithWindow();
    const calls = [];
    const remove = registry.addWindowKeydownListener(() => { calls.push("a"); return false; });
    registry.addWindowKeydownListener(() => { calls.push("b"); return true; });
    remove();
    const handled = listeners.get("keydown")[0]({});
    ok(handled);
    deepEqual(calls, ["b"], "the removed entry no longer dispatches");
  });
});

describe("shipping", () => {
  it("loads before the desktop bundle consumers", () => {
    const assetsSource = readFileSync(fileURLToPath(new URL("../assets.rs", import.meta.url)), "utf8");
    const registryIndex = assetsSource.indexOf("assets/desktop/app_js/keybind_registry.js");
    const coreIndex = assetsSource.indexOf("assets/desktop/app_js/core.js");
    ok(registryIndex !== -1 && coreIndex !== -1, "both files ship in the desktop bundle");
    ok(registryIndex < coreIndex, "registry loads before core.js");
  });

  it("dispatchers carry a registry fallback for modified bindings", () => {
    const webuiSource = readFileSync(fileURLToPath(new URL("./desktop/app_js/shortcuts.js", import.meta.url)), "utf8");
    const gitSource = readFileSync(fileURLToPath(new URL("./desktop/git_ui/shortcuts.js", import.meta.url)), "utf8");
    ok(webuiSource.includes("window.HerdrKeybindRegistry"), "webui dispatcher consults the registry");
    ok(gitSource.includes("globalThis.HerdrKeybindRegistry"), "git dispatcher consults the registry");
    const coreSource = readFileSync(fileURLToPath(new URL("./desktop/app_js/core.js", import.meta.url)), "utf8");
    ok(coreSource.includes("options.keybinds"), "settings persist the flat map");
    ok(coreSource.includes("registry.keybindsFromOptions"), "normalizeOptions migrates legacy scopes");
  });

  it("keeps the source free of em dashes", () => {
    for (const text of [registrySource]) ok(!text.includes("\u2014") && !text.includes("\u2013"), "no em or en dashes");
  });
});