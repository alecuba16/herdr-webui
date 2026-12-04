// Design-mode element grab: capture a clicked element's selector, readable
// path and a computed-style subset over herdr's own document for bug
// reporting. Ported from Orca's grab-guest scripts (element-context +
// foundation); the Electron screenshot step has no vanilla web
// replacement, so the payload ships without pixels.
(function () {
  "use strict";

  const BUDGET = {
    textSnippetMaxLength: 200,
    nearbyTextEntryMaxLength: 200,
    nearbyTextMaxEntries: 10,
    ancestorPathMaxEntries: 10,
    nearbyElementsMaxEntries: 6,
    nearbyElementMaxLength: 160,
    selectorMaxLength: 700,
    pathMaxLength: 900,
  };
  const NEARBY_ELEMENT_SCAN_LIMIT = 80;
  const TEXT_NODE_SCAN_LIMIT = 80;

  // Same secret heuristic as Orca: ids, classes and attributes carrying
  // these tokens are dropped from selectors and paths.
  const SECRET_PATTERNS = [
    "access_token", "auth_token", "api_key", "apikey", "client_secret",
    "oauth_state", "x-amz-", "session_id", "sessionid", "csrf",
    "secret", "password", "passwd",
  ];

  const STYLE_PROPS = [
    "display", "position", "width", "height", "margin", "padding",
    "color", "backgroundColor", "border", "borderRadius", "fontFamily",
    "fontSize", "fontWeight", "lineHeight", "textAlign", "zIndex",
  ];

  function clampStr(s, max) {
    if (!s || typeof s !== "string") return "";
    if (s.length <= max) return s;
    return s.slice(0, max) + " (truncated)";
  }

  function containsSecret(value) {
    if (!value) return false;
    const lower = value.toLowerCase();
    return SECRET_PATTERNS.some((p) => lower.indexOf(p) !== -1);
  }

  function cssEscape(value) {
    if (typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function")
      return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => "\\" + ch);
  }

  function looksHashy(value) {
    return /^[A-Za-z0-9_-]{12,}$/.test(value) && /\d/.test(value) && /[A-Z]/.test(value);
  }

  function getStableClasses(el, maxCount) {
    if (!el.classList) return [];
    const result = [];
    for (let i = 0; i < el.classList.length && result.length < maxCount; i++) {
      const cls = el.classList[i];
      if (!cls || cls.length > 60 || containsSecret(cls)) continue;
      if (/^css-[a-z0-9]+$/i.test(cls) || looksHashy(cls)) continue;
      result.push(cls);
    }
    return result;
  }

  function buildSelectorPart(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id;
    if (id && !containsSecret(id)) return tag + "#" + cssEscape(id);
    const classes = getStableClasses(el, 2);
    if (classes.length > 0)
      return tag + classes.map((cls) => "." + cssEscape(cls)).join("");
    return tag;
  }

  function isUniqueSelector(selector) {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch (e) {
      return false;
    }
  }

  function getNthOfTypeSuffix(current) {
    const tag = current.tagName;
    let index = 1;
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === tag) index++;
      sibling = sibling.previousElementSibling;
    }
    if (index > 1) return ":nth-of-type(" + index + ")";
    sibling = current.nextElementSibling;
    while (sibling) {
      if (sibling.tagName === tag) return ":nth-of-type(1)";
      sibling = sibling.nextElementSibling;
    }
    return "";
  }

  function buildSelector(el) {
    const parts = [];
    let current = el;
    while (
      current &&
      current.nodeType === 1 &&
      current !== document.body &&
      parts.length < 10
    ) {
      let part = buildSelectorPart(current);
      const parent = current.parentElement;
      if (parent && !isUniqueSelector(parts.concat([part]).reverse().join(" > ")))
        part += getNthOfTypeSuffix(current);
      parts.unshift(part);
      const selector = parts.join(" > ");
      if (isUniqueSelector(selector))
        return clampStr(selector, BUDGET.selectorMaxLength);
      current = parent;
    }
    return clampStr(parts.join(" > ") || el.tagName.toLowerCase(), BUDGET.selectorMaxLength);
  }

  function buildReadablePath(el) {
    const parts = [];
    let current = el;
    while (current && current !== document.documentElement && parts.length < 6) {
      const tag = current.tagName.toLowerCase();
      if (tag === "html" || tag === "body") break;
      let label = tag;
      const aria = current.getAttribute("aria-label");
      const role = current.getAttribute("role");
      const stableClasses = getStableClasses(current, 1);
      if (current.id && !containsSecret(current.id)) {
        label = "#" + cssEscape(current.id);
      } else if (aria && !containsSecret(aria)) {
        label = tag + '[aria-label="' + clampStr(aria, 40).replace(/"/g, '\\"') + '"]';
      } else if (role && !containsSecret(role)) {
        label = tag + '[role="' + clampStr(role, 30).replace(/"/g, '\\"') + '"]';
      } else if (stableClasses.length > 0) {
        label = "." + cssEscape(stableClasses[0]);
      }
      parts.unshift(label);
      current = current.parentElement;
    }
    return clampStr(parts.join(" > "), BUDGET.pathMaxLength);
  }

  function buildFullPath(el) {
    const parts = [];
    let current = el;
    while (
      current &&
      current.nodeType === 1 &&
      current !== document.documentElement &&
      parts.length < 20
    ) {
      parts.unshift(buildSelectorPart(current));
      current = current.parentElement;
    }
    return clampStr(parts.join(" > "), BUDGET.pathMaxLength);
  }

  function isWhitespaceCode(code) {
    return (
      code === 32 || (code >= 9 && code <= 13) || code === 160 ||
      code === 5760 || (code >= 8192 && code <= 8202) || code === 8232 ||
      code === 8233 || code === 8239 || code === 8287 || code === 12288 ||
      code === 65279
    );
  }

  function getBoundedText(el, max) {
    try {
      const walker = document.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
      let text = "";
      let pendingSpace = false;
      let inspected = 0;
      const limit = max + 20;
      let node = walker.nextNode();
      while (node && text.length < limit && inspected < TEXT_NODE_SCAN_LIMIT) {
        inspected++;
        const value = String(node.nodeValue || "");
        for (let i = 0; i < value.length && text.length < limit; i++) {
          const code = value.charCodeAt(i);
          if (isWhitespaceCode(code)) {
            if (text.length > 0) pendingSpace = true;
            continue;
          }
          if (pendingSpace) {
            text += " ";
            pendingSpace = false;
            if (text.length >= limit) break;
          }
          text += value.charAt(i);
        }
        node = walker.nextNode();
      }
      return clampStr(text, max);
    } catch (e) {
      return "";
    }
  }

  function getComputedStyleSubset(el) {
    const cs = window.getComputedStyle(el);
    const result = {};
    for (let i = 0; i < STYLE_PROPS.length; i++) {
      result[STYLE_PROPS[i]] =
        cs.getPropertyValue(STYLE_PROPS[i].replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())) || "";
    }
    return result;
  }

  function getAncestorPath(el) {
    const path = [];
    let current = el.parentElement;
    while (
      current &&
      current !== document.documentElement &&
      path.length < BUDGET.ancestorPathMaxEntries
    ) {
      const tag = current.tagName.toLowerCase();
      const role = current.getAttribute("role");
      path.push(role ? tag + "[role=" + role + "]" : tag);
      current = current.parentElement;
    }
    return path;
  }

  function getNearbyText(el) {
    const results = [];
    const parent = el.parentElement;
    if (!parent) return results;
    const addSiblingText = (sibling) => {
      if (!sibling) return;
      const text = getBoundedText(sibling, BUDGET.nearbyTextEntryMaxLength);
      if (text) results.push(clampStr(text, BUDGET.nearbyTextEntryMaxLength));
    };
    let inspected = 0;
    let previous = el.previousElementSibling;
    let next = el.nextElementSibling;
    while (
      results.length < BUDGET.nearbyTextMaxEntries &&
      inspected < NEARBY_ELEMENT_SCAN_LIMIT &&
      (previous || next)
    ) {
      if (previous) {
        const p = previous;
        previous = previous.previousElementSibling;
        inspected++;
        addSiblingText(p);
      }
      if (
        next &&
        results.length < BUDGET.nearbyTextMaxEntries &&
        inspected < NEARBY_ELEMENT_SCAN_LIMIT
      ) {
        const n = next;
        next = next.nextElementSibling;
        inspected++;
        addSiblingText(n);
      }
    }
    return results;
  }

  function getNearbyElements(el) {
    const parent = el.parentElement;
    if (!parent) return [];
    const result = [];
    const addSibling = (sibling) => {
      if (!sibling || sibling === el) return;
      const rect = sibling.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      let label = sibling.tagName.toLowerCase();
      const stableClasses = getStableClasses(sibling, 1);
      if (stableClasses.length > 0) label += "." + stableClasses[0];
      const text = getBoundedText(sibling, 50);
      if (text) label += ' "' + clampStr(text, 50) + '"';
      result.push(clampStr(label, BUDGET.nearbyElementMaxLength));
    };
    let inspected = 0;
    let previous = el.previousElementSibling;
    let next = el.nextElementSibling;
    while (
      result.length < BUDGET.nearbyElementsMaxEntries &&
      inspected < NEARBY_ELEMENT_SCAN_LIMIT &&
      (previous || next)
    ) {
      if (previous) {
        const p = previous;
        previous = previous.previousElementSibling;
        inspected++;
        addSibling(p);
      }
      if (
        next &&
        result.length < BUDGET.nearbyElementsMaxEntries &&
        inspected < NEARBY_ELEMENT_SCAN_LIMIT
      ) {
        const n = next;
        next = next.nextElementSibling;
        inspected++;
        addSibling(n);
      }
    }
    return result;
  }

  function extractPayload(el) {
    return {
      selector: buildSelector(el),
      readablePath: buildReadablePath(el),
      fullPath: buildFullPath(el),
      tagName: el.tagName.toLowerCase(),
      styles: getComputedStyleSubset(el),
      textSnippet: getBoundedText(el, BUDGET.textSnippetMaxLength),
      ancestorPath: getAncestorPath(el),
      nearbyText: getNearbyText(el),
      nearbyElements: getNearbyElements(el),
      capturedAt: new Date().toISOString(),
    };
  }

  // ---- overlay picker over herdr's own document ----
  // Orca arms the picker from the main process; here the document itself
  // hosts the highlight, one pick resolves, Escape cancels.
  let host = null;
  let highlightBox = null;
  let hoverLabel = null;
  let currentEl = null;
  let active = false;
  let lastPayload = null;

  const PRESS_EVENTS = [
    "pointerdown", "mousedown", "pointerup", "mouseup",
    "dblclick", "auxclick", "click", "contextmenu",
  ];

  function ensureOverlay() {
    if (host) return;
    host = document.createElement("div");
    host.id = "herdr-design-grab-host";
    host.style.cssText =
      "position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;cursor:crosshair;";
    host.addEventListener("mousemove", onPointerMove, true);
    PRESS_EVENTS.forEach((type) => host.addEventListener(type, onPress, true));
    document.documentElement.appendChild(host);
    highlightBox = document.createElement("div");
    highlightBox.style.cssText =
      "position:fixed;border:2px solid rgba(255,255,255,0.9);border-radius:3px;pointer-events:none;display:none;background:rgba(255,255,255,0.08);box-shadow:0 0 0 1px rgba(0,0,0,0.3),0 2px 8px rgba(0,0,0,0.15);";
    host.appendChild(highlightBox);
    hoverLabel = document.createElement("div");
    hoverLabel.style.cssText =
      "position:fixed;padding:3px 8px;background:rgba(30,30,30,0.92);color:#e5e5e5;font:11px/1.4 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;border-radius:4px;pointer-events:none;white-space:nowrap;display:none;max-width:300px;overflow:hidden;text-overflow:ellipsis;";
    host.appendChild(hoverLabel);
  }

  function updateHighlight(el) {
    if (!el || el === document.documentElement || el === document.body) {
      highlightBox.style.display = "none";
      hoverLabel.style.display = "none";
      currentEl = null;
      return;
    }
    currentEl = el;
    const rect = el.getBoundingClientRect();
    highlightBox.style.left = rect.x + "px";
    highlightBox.style.top = rect.y + "px";
    highlightBox.style.width = rect.width + "px";
    highlightBox.style.height = rect.height + "px";
    highlightBox.style.display = "block";
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role");
    let text = getBoundedText(el, 40);
    if (text.length > 40) text = text.slice(0, 37) + "...";
    const parts = [tag];
    if (role) parts.push("role=" + role);
    if (text) parts.push('"' + text + '"');
    parts.push(Math.round(rect.width) + "x" + Math.round(rect.height));
    hoverLabel.textContent = parts.join("  ");
    hoverLabel.style.display = "block";
    hoverLabel.style.left = Math.min(rect.x, window.innerWidth - 300) + "px";
    hoverLabel.style.top = Math.max(0, rect.y - 26) + "px";
  }

  function hitAt(x, y) {
    host.style.pointerEvents = "none";
    let el = null;
    try {
      el = document.elementFromPoint(x, y);
    } finally {
      host.style.pointerEvents = "all";
    }
    return el;
  }

  function onPointerMove(e) {
    const el = hitAt(e.clientX, e.clientY);
    if (el) updateHighlight(el);
  }

  function onPress(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== "click") return;
    const el = hitAt(e.clientX, e.clientY);
    updateHighlight(el);
    if (el && el !== document.documentElement && el !== document.body) {
      lastPayload = extractPayload(el);
      stop();
    }
  }

  function onOverlayKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      lastPayload = null;
      stop();
    }
  }

  function stop() {
    active = false;
    window.removeEventListener("keydown", onOverlayKeyDown, true);
    if (host) host.remove();
    host = null;
    highlightBox = null;
    hoverLabel = null;
    currentEl = null;
  }

  function start() {
    if (active) return;
    active = true;
    ensureOverlay();
    window.addEventListener("keydown", onOverlayKeyDown, true);
  }

  // The captured payload feeds the next prompt-card submission when a
  // card is open, otherwise it stays retrievable for a bug report.
  function deliverToPromptCard(payload) {
    const input = document.querySelector("#promptCardInput");
    if (!input) return false;
    const summary =
      payload.tagName + " " + payload.selector + " | " + payload.textSnippet;
    const previous = input.value;
    input.value = (previous ? previous + "\n" : "") + "[grab] " + summary;
    return true;
  }

  function captured() {
    return lastPayload;
  }

  function isActive() {
    return active;
  }

  globalThis.HerdrDesignGrab = {
    start,
    stop,
    isActive,
    captured,
    deliverToPromptCard,
    // Test surface: pure capture helpers.
    _extract: extractPayload,
    _buildSelector: buildSelector,
    _buildReadablePath: buildReadablePath,
    _containsSecret: containsSecret,
    _looksHashy: looksHashy,
  };
})();
