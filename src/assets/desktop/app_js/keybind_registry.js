// Unified keybind registry: single declaration, parsing, matching and
// conflict scan for webui, git and file-browser bindings. Port of orca
// parser.ts + matching-key.ts. Kept as a classic script so both the
// desktop bundle and the git_ui bundle (separate <script> loads) see it.
(function () {
  const SIMPLE_KEY_TOKENS = Object.assign(Object.create(null), {
    "[": "BracketLeft",
    "]": "BracketRight",
    "{": "BracketLeft",
    "}": "BracketRight",
    "-": "Minus",
    "_": "Underscore",
    "=": "Equal",
    "+": "Plus",
    ",": "Comma",
    ".": "Period",
    "/": "Slash",
    "\\": "Backslash",
    ";": "Semicolon",
    "'": "Quote",
    "`": "Backquote",
    "?": "Slash",
    ":": "Semicolon",
    "<": "Comma",
    ">": "Period",
    "~": "Backquote",
    "|": "Backslash",
    "\"": "Quote",
    "!": "Digit1",
    "@": "Digit2",
    "#": "Digit3",
    "$": "Digit4",
    "%": "Digit5",
    "^": "Digit6",
    "&": "Digit7",
    "*": "Digit8",
    "(": "Digit9",
    ")": "Digit0",
    RETURN: "Enter",
    ESC: "Escape",
    SPACEBAR: "Space",
    PGUP: "PageUp",
    PGDN: "PageDown",
    PLUS: "Plus",
    MINUS: "Minus",
    EQUAL: "Equal",
    UNDERSCORE: "Underscore",
    ARROWLEFT: "ArrowLeft",
    LEFT: "ArrowLeft",
    ARROWRIGHT: "ArrowRight",
    RIGHT: "ArrowRight",
    ARROWUP: "ArrowUp",
    UP: "ArrowUp",
    ARROWDOWN: "ArrowDown",
    DOWN: "ArrowDown",
    PAGEUP: "PageUp",
    PAGEDOWN: "PageDown",
    BACKSPACE: "Backspace",
    END: "End",
    HOME: "Home",
    DELETE: "Delete",
    DEL: "Delete",
    INSERT: "Insert",
    INS: "Insert",
    ENTER: "Enter",
    TAB: "Tab",
    ESCAPE: "Escape",
    SPACE: "Space",
    BRACKETLEFT: "BracketLeft",
    BRACKETRIGHT: "BracketRight",
    NUMPADADD: "NumpadAdd",
    NUMPADSUBTRACT: "NumpadSubtract",
    ADD: "NumpadAdd",
    SUBTRACT: "NumpadSubtract",
    COMMA: "Comma",
    PERIOD: "Period",
    SLASH: "Slash",
    BACKSLASH: "Backslash",
    SEMICOLON: "Semicolon",
    QUOTE: "Quote",
    BACKQUOTE: "Backquote",
  });
  const PUNCTUATION_TOKENS = new Set(
    ["Minus", "Underscore", "Equal", "Plus", "Comma", "Period", "Slash", "Backslash", "Semicolon", "Quote", "Backquote", "BracketLeft", "BracketRight"],
  );
  const SHIFT_AGNOSTIC_KEY_TOKENS = new Set(["Plus", "Underscore"]);

  function isFunctionKeyToken(key) {
    return /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
  }

  function normalizeKeyToken(token) {
    if (token === " ") return "Space";
    const trimmed = token.trim();
    if (!trimmed) return null;
    const upper = trimmed.toUpperCase();
    if (upper.length === 1 && upper >= "A" && upper <= "Z") return upper;
    if (upper.length === 1 && upper >= "0" && upper <= "9") return upper;
    if (isFunctionKeyToken(upper)) return upper;
    return SIMPLE_KEY_TOKENS[upper] || null;
  }

  // 'KeyA' style codes are the legacy herdr chord format; accepted here so
  // stored options parse with the same engine instead of a second grammar.
  function normalizeCodeToken(token) {
    const match = /^(Key|Digit)([A-Z0-9])$/.exec(token);
    return match ? match[2] : null;
  }

  function parseModifierToken(rawPart) {
    const part = rawPart.toLowerCase();
    if (part === "mod" || part === "cmdorctrl" || part === "commandorcontrol") return "Mod";
    if (part === "cmd" || part === "command" || part === "meta" || rawPart === "\u2318") return "Cmd";
    if (part === "ctrl" || part === "control" || rawPart === "\u2303") return "Ctrl";
    if (part === "alt" || part === "option" || part === "opt" || rawPart === "\u2325") return "Alt";
    if (part === "shift" || rawPart === "\u21e7") return "Shift";
    return null;
  }

  function applyModifierToken(parsed, modifier) {
    if (modifier === "Mod") parsed.mod = true;
    else if (modifier === "Cmd") parsed.meta = true;
    else if (modifier === "Ctrl") parsed.control = true;
    else if (modifier === "Alt") parsed.alt = true;
    else parsed.shift = true;
  }

  function parseKeybinding(binding) {
    if (typeof binding !== "string" || !binding.trim()) return null;
    // '+' is both separator and a key; a trailing '+' after a separator is the key.
    const trimmed = binding.trimEnd();
    const endsWithPlusKey = trimmed.endsWith("+")
      && (trimmed.length === 1 || trimmed.slice(0, -1).trimEnd().endsWith("+") || trimmed.slice(0, -1).trimEnd() === "");
    const rawParts = binding.split("+").map((part) => part.trim()).filter(Boolean);
    const parsed = { mod: false, meta: false, control: false, alt: false, shift: false, key: "" };
    for (const rawPart of rawParts) {
      const modifier = parseModifierToken(rawPart);
      if (modifier) {
        applyModifierToken(parsed, modifier);
        continue;
      }
      if (parsed.key) return null;
      const key = normalizeKeyToken(rawPart) || normalizeCodeToken(rawPart);
      if (!key) return null;
      parsed.key = key;
    }
    if (!parsed.key && endsWithPlusKey) parsed.key = "Plus";
    return parsed.key ? parsed : null;
  }

  function platformModifiers(parsed, isMac) {
    return {
      meta: parsed.meta || (parsed.mod && isMac),
      control: parsed.control || (parsed.mod && !isMac),
      alt: parsed.alt,
      shift: parsed.shift,
    };
  }

  function isMacPlatform() {
    try {
      return typeof navigator !== "undefined"
        && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
    } catch (_) {
      return false;
    }
  }

  function logicalKeyTokenFromInput(input) {
    const key = String(input.key || "");
    if (!key || ["Control", "Alt", "Shift", "Meta", "Dead"].includes(key)) return null;
    if (key === " ") return "Space";
    // Single glyphs resolve through the token table so '?' reports Slash,
    // the same logical name a binding uses for that physical key.
    if (key.length === 1) return SIMPLE_KEY_TOKENS[key] || key.toUpperCase();
    if (isFunctionKeyToken(key) || SIMPLE_KEY_TOKENS[key.toUpperCase()] || /^(Arrow|Page)(Up|Down|Left|Right)$/.test(key) || ["Backspace", "Delete", "Enter", "Escape", "Tab", "Home", "End"].includes(key)) return key;
    return null;
  }

  // Pure letter keys only report their letter from e.key; with modifiers
  // pressed some layouts report composed text, so fall back to e.code.
  function canFallBackToPhysicalCode(input) {
    return !input.altKey;
  }

  function physicalCodeKeyTokenFromInput(input) {
    const code = String(input.code || "");
    if (!code) return null;
    const keyMatch = /^Key([A-Z])$/.exec(code);
    if (keyMatch) return keyMatch[1];
    const digitMatch = /^Digit([0-9])$/.exec(code);
    if (digitMatch) return digitMatch[1];
    if (isFunctionKeyToken(code)) return code;
    return SIMPLE_KEY_TOKENS[code.toUpperCase()] || code;
  }

  function keyMatches(parsedKey, input, parsed, isMac) {
    if (parsedKey.length === 1 && parsedKey >= "A" && parsedKey <= "Z") {
      const logicalKey = logicalKeyTokenFromInput(input);
      if (logicalKey && logicalKey.length === 1 && logicalKey >= "A" && logicalKey <= "Z") return logicalKey === parsedKey;
      if (!canFallBackToPhysicalCode(input) && !(isMac && parsed.alt)) return false;
      return physicalCodeKeyTokenFromInput(input) === parsedKey;
    }
    if (parsedKey.length === 1 && parsedKey >= "0" && parsedKey <= "9") {
      const logicalKey = logicalKeyTokenFromInput(input);
      if (logicalKey && logicalKey.length === 1) return logicalKey === parsedKey;
      if (!canFallBackToPhysicalCode(input)) return false;
      return physicalCodeKeyTokenFromInput(input) === parsedKey;
    }
    if (parsedKey === "NumpadAdd" || parsedKey === "NumpadSubtract") {
      return physicalCodeKeyTokenFromInput(input) === parsedKey || logicalKeyTokenFromInput(input) === parsedKey;
    }
    if (PUNCTUATION_TOKENS.has(parsedKey)) {
      // Shortcuts name logical punctuation; layouts can report the same
      // glyph from different physical codes, so try logical first. An
      // unknown composed glyph is not semantic punctuation: fall through
      // to the physical code compare.
      const semanticKey = logicalKeyTokenFromInput(input);
      if (semanticKey !== null && PUNCTUATION_TOKENS.has(semanticKey)) return semanticKey === parsedKey;
      if (!canFallBackToPhysicalCode(input) && !(isMac && parsed.alt)) return false;
      return physicalCodeKeyTokenFromInput(input) === parsedKey;
    }
    const logicalKey = logicalKeyTokenFromInput(input);
    if (logicalKey !== null) return logicalKey === parsedKey;
    if (!canFallBackToPhysicalCode(input)) return false;
    return physicalCodeKeyTokenFromInput(input) === parsedKey;
  }

  function matchBinding(parsed, input, isMac) {
    if (!parsed || !input) return false;
    const mac = isMac === undefined ? isMacPlatform() : isMac;
    const expected = platformModifiers(parsed, mac);
    if (Boolean(input.metaKey) !== expected.meta) return false;
    if (Boolean(input.ctrlKey) !== expected.control) return false;
    if (Boolean(input.altKey) !== expected.alt) return false;
    // '+' and '_' need Shift on US layouts but not on others.
    if (!SHIFT_AGNOSTIC_KEY_TOKENS.has(parsed.key) && Boolean(input.shiftKey) !== expected.shift) return false;
    return keyMatches(parsed.key, input, parsed, mac);
  }

  // Conflict identity: one string per platform-resolved binding, so a
  // scan can flag pairs that only differ in how they were written.
  function keybindingConflictIdentity(parsed, isMac) {
    const mac = isMac === undefined ? isMacPlatform() : isMac;
    const modifiers = platformModifiers(parsed, mac);
    return [
      modifiers.meta ? "Meta" : "",
      modifiers.control ? "Control" : "",
      modifiers.alt ? "Alt" : "",
      modifiers.shift && !SHIFT_AGNOSTIC_KEY_TOKENS.has(parsed.key) ? "Shift" : "",
      parsed.key,
    ].join("+");
  }

  function identityForBinding(binding, isMac) {
    const parsed = parseKeybinding(binding);
    return parsed ? keybindingConflictIdentity(parsed, isMac) : binding;
  }

  // Legacy storage kept three scope maps; the registry stores one flat
  // map keyed by "webui:"/"git:"/"files:" + action. Translation keeps
  // stored strings untouched, so a rollback loses nothing.
  const LEGACY_SCOPES = ["webuiShortcuts", "gitShortcuts", "fileBrowserShortcuts"];
  const LEGACY_SCOPE_PREFIX = {
    webuiShortcuts: "webui:",
    gitShortcuts: "git:",
    fileBrowserShortcuts: "files:",
  };

  function commandIdFor(scope, action) {
    const prefix = LEGACY_SCOPE_PREFIX[scope];
    return prefix ? `${prefix}${action}` : null;
  }

  function legacyKeybindsToMap(optionsBlob) {
    const flat = {};
    if (!optionsBlob || typeof optionsBlob !== "object") return flat;
    for (const scope of LEGACY_SCOPES) {
      const prefix = LEGACY_SCOPE_PREFIX[scope];
      const map = optionsBlob[scope];
      if (!map || typeof map !== "object") continue;
      for (const action of Object.keys(map)) {
        const value = map[action];
        if (typeof value === "string" && value.trim()) flat[`${prefix}${action}`] = value.trim();
      }
    }
    return flat;
  }

  function keybindsFromOptions(optionsBlob, defaultsForId) {
    const flat = {};
    const ids = Object.keys(defaultsForId || {});
    for (const id of ids) flat[id] = defaultsForId[id];
    const stored = optionsBlob && typeof optionsBlob === "object" ? optionsBlob.keybinds : null;
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const id of ids) {
        if (typeof stored[id] === "string") flat[id] = stored[id].trim();
        else if (stored[id] === "") flat[id] = "";
      }
    }
    // One-release migration: the legacy scope map carries the user's
    // live edits, while a flat entry equal to the default was only
    // seeded at boot, never customized. Legacy wins over seeded
    // defaults; an explicitly changed (or cleared) flat entry wins.
    const legacy = legacyKeybindsToMap(optionsBlob);
    for (const id of Object.keys(legacy)) {
      if (!ids.includes(id)) continue;
      if (flat[id] === defaultsForId[id]) flat[id] = legacy[id];
    }
    return flat;
  }

  // True when two command ids share a conflict identity and can both be
  // active in one keydown, so the pair is ambiguous, not just duplicated.
  function findIdentityConflicts(bindings, gatesActiveTogether) {
    const byIdentity = Object.create(null);
    const conflicts = [];
    for (const id of Object.keys(bindings)) {
      const binding = bindings[id];
      if (!binding) continue;
      const identity = identityForBinding(binding);
      byIdentity[identity] = byIdentity[identity] || [];
      byIdentity[identity].push(id);
    }
    for (const identity of Object.keys(byIdentity)) {
      const ids = byIdentity[identity];
      if (ids.length < 2) continue;
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          if (gatesActiveTogether(ids[i], ids[j])) conflicts.push({ identity, a: ids[i], b: ids[j] });
        }
      }
    }
    return conflicts;
  }

  function bindingsIdentical(a, b, isMac) {
    if (!a || !b) return false;
    return identityForBinding(a, isMac) === identityForBinding(b, isMac);
  }

  // Single window keydown listener: dispatchers register their match/handle
  // tables here instead of attaching their own capture listeners, so the
  // browser runs one arbitration order for every consumer. Entries keep
  // their original registration order; a handler returning true marks the
  // event consumed and later entries never see it (the equivalent of the
  // per-listener stopImmediatePropagation the old listeners called).
  let keydownListeners = [];
  let windowListenerInstalled = false;

  function dispatchKeydown(event) {
    for (const entry of keydownListeners.slice()) {
      let ran = false;
      try {
        ran = entry.handler(event) === true;
      } catch (_) {
        ran = false;
      }
      if (ran) return true;
    }
    return false;
  }

  function addWindowKeydownListener(handler) {
    const entry = { handler };
    keydownListeners.push(entry);
    if (!windowListenerInstalled) {
      windowListenerInstalled = true;
      // Capture phase, like every collapsed listener before it.
      window.addEventListener("keydown", dispatchKeydown, true);
    }
    return () => {
      keydownListeners = keydownListeners.filter((e) => e !== entry);
    };
  }

  globalThis.HerdrKeybindRegistry = {
    parseKeybinding,
    matchBinding,
    platformModifiers,
    identityForBinding,
    keybindingConflictIdentity,
    legacyKeybindsToMap,
    keybindsFromOptions,
    commandIdFor,
    findIdentityConflicts,
    bindingsIdentical,
    isMacPlatform,
    addWindowKeydownListener,
  };
})();