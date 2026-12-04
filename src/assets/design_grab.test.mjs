// Unit tests for the design-mode element grab
// (src/assets/desktop/app_js/design_grab.js). The module runs against a
// small fake DOM that implements exactly the surface the Orca-ported
// capture helpers touch: querySelectorAll over " > " part chains,
// TreeWalker text scans, and getComputedStyle.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const MODULE_PATH = path.join(here, "desktop/app_js/design_grab.js");
const moduleScript = new vm.Script(readFileSync(MODULE_PATH, "utf8"), {
  filename: MODULE_PATH,
});

// Minimal element: classList is a plain array (indexed access + length),
// children are element or text nodes, attributes via get/setAttribute.
function el(tagName, props = {}) {
  const node = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    id: props.id || "",
    classList: props.classList || [],
    attrs: new Map(props.attrs || []),
    childNodes: props.childNodes || [],
    parentElement: props.parentElement || null,
    previousElementSibling: props.previousElementSibling || null,
    nextElementSibling: props.nextElementSibling || null,
    _styles: props.styles || {},
    style: {},
    textContent: "",
    listeners: {},
    getBoundingClientRect() {
      return { x: 0, y: 0, width: 100, height: 20 };
    },
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    },
    setAttribute(name, value) {
      this.attrs.set(name, value);
    },
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    appendChild(child) {
      this.childNodes.push(child);
      return child;
    },
    remove() {
      const parent = this.parentElement;
      if (parent) {
        const i = parent.childNodes.indexOf(this);
        if (i !== -1) parent.childNodes.splice(i, 1);
      }
    },
  };
  return node;
}

function text(value) {
  return { nodeType: 3, nodeValue: value };
}

// Selectors the builder emits: parts joined by " > ", each part
// tag[#id][.cls][.cls][:nth-of-type(n)]. Match from the root down.
function partMatches(node, part) {
  const nthMatch = part.match(/^(.*?):nth-of-type\((\d+)\)$/);
  let base = part;
  let nth = 0;
  if (nthMatch) {
    base = nthMatch[1];
    nth = Number(nthMatch[2]);
  }
  const m = base.match(/^([a-z]+)(?:#([^\s.]+))?((?:\.[^.\s]+)*)$/);
  if (!m) return false;
  const [, tag, id, clsStr] = m;
  if (node.tagName.toLowerCase() !== tag) return false;
  if (id && node.id !== id) return false;
  const classes = clsStr ? clsStr.slice(1).split(".") : [];
  for (const cls of classes) {
    if (!node.classList.includes(cls)) return false;
  }
  if (nth) {
    let index = 1;
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === node.tagName) index++;
      sibling = sibling.previousElementSibling;
    }
    if (index !== nth) return false;
  }
  return true;
}

function collect(root, out) {
  out.push(root);
  for (const child of root.childNodes) if (child.nodeType === 1) collect(child, out);
  return out;
}

function matchesChain(node, parts) {
  // Last part must match node; earlier parts must match an ancestor
  // chain in order.
  if (!partMatches(node, parts[parts.length - 1])) return false;
  let current = node.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (current && !partMatches(current, parts[i])) current = current.parentElement;
    if (!current) return false;
    current = current.parentElement;
  }
  return true;
}

function makeContext(documentElement, body) {
  const all = collect(documentElement, []);
  const document = {
    documentElement,
    body,
    createElement(tag) {
      const node = el(tag);
      node.parentElement = documentElement;
      return node;
    },
    querySelectorAll(selector) {
      return all.filter((node) => matchesChain(node, selector.split(" > ")));
    },
    querySelector(selector) {
      if (selector.startsWith("#")) {
        const found = [];
        collect(documentElement, found);
        return found.find((n) => n.id === selector.slice(1)) || null;
      }
      return document.querySelectorAll(selector)[0] || null;
    },
    createTreeWalker(root) {
      const texts = [];
      (function walk(node) {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) texts.push(child);
          else walk(child);
        }
      })(root);
      let i = 0;
      return { nextNode: () => (i < texts.length ? texts[i++] : null) };
    },
  };
  const window = {
    getComputedStyle(node) {
      return {
        getPropertyValue(name) {
          return node._styles[name] || "";
        },
      };
    },
    innerWidth: 1200,
    addEventListener() {},
    removeEventListener() {},
  };
  const context = vm.createContext({
    window,
    document,
    CSS: undefined,
    Node: { ELEMENT_NODE: 1 },
  });
  moduleScript.runInContext(context);
  return context.HerdrDesignGrab;
}

// Fixture: a toolbar with three buttons, one carrying an id, one a
// stable class, one nothing; plus a hashy-class button that must be
// skipped when building selectors.
function fixture() {
  const body = el("body");
  const app = el("div", { parentElement: body, classList: ["app"] });
  body.childNodes.push(app);
  const toolbar = el("div", {
    parentElement: app,
    classList: ["toolbar"],
    attrs: [["role", "toolbar"]],
  });
  app.childNodes.push(toolbar);
  const save = el("button", {
    parentElement: toolbar,
    id: "saveBtn",
    classList: ["btn", "primary"],
    childNodes: [text("Save")],
    styles: { display: "inline-block", "background-color": "#1f6feb", "font-size": "13px" },
  });
  const cancel = el("button", {
    parentElement: toolbar,
    classList: ["btn"],
    childNodes: [text("Cancel")],
    previousElementSibling: save,
    styles: { display: "inline-block" },
  });
  save.nextElementSibling = cancel;
  const ghost = el("button", {
    parentElement: toolbar,
    classList: ["css-x7k2p9AbQ1"],
    childNodes: [text("Ghost")],
    previousElementSibling: cancel,
  });
  cancel.nextElementSibling = ghost;
  toolbar.childNodes.push(save, cancel, ghost);
  const labeled = el("div", {
    parentElement: app,
    attrs: [["aria-label", "Session panel"]],
    childNodes: [text("panel body")],
  });
  app.childNodes.push(labeled);
  const secretBtn = el("input", {
    parentElement: app,
    id: "passwordField",
    classList: ["user_api_key_field"],
    attrs: [["name", "api_key"]],
  });
  app.childNodes.push(secretBtn);
  const documentElement = el("html");
  documentElement.childNodes.push(body);
  body.parentElement = documentElement;
  return { documentElement, body, save, cancel, ghost, labeled, secretBtn };
}

describe("design grab selector building", () => {
  it("prefers the id and stops as soon as the selector is unique", () => {
    const { documentElement, body, save } = fixture();
    const grab = makeContext(documentElement, body);
    assert.equal(grab._buildSelector(save), "button#saveBtn");
  });

  it("disambiguates same-tag siblings with nth-of-type", () => {
    const { documentElement, body, cancel } = fixture();
    const grab = makeContext(documentElement, body);
    // .btn alone matches both buttons; the nth-of-type suffix must pin
    // the second one.
    const selector = grab._buildSelector(cancel);
    assert.match(selector, /:nth-of-type\(2\)/);
  });

  it("skips hashy and css-prefixed classes", () => {
    const { documentElement, body, ghost } = fixture();
    const grab = makeContext(documentElement, body);
    const selector = grab._buildSelector(ghost);
    assert.ok(!selector.includes("css-x7k2p9AbQ1"), "hashy class excluded");
    assert.ok(selector.startsWith("button"), "tag-only part for classless element");
  });

  it("drops secret-bearing ids, classes and attributes", () => {
    const { documentElement, body, secretBtn } = fixture();
    const grab = makeContext(documentElement, body);
    assert.ok(grab._containsSecret("user_api_key"), "api_key flagged");
    assert.ok(grab._looksHashy("x7k2p9AbQ1zz"), "hashy class detected");
    const selector = grab._buildSelector(secretBtn);
    assert.ok(!selector.includes("passwordField"), "secret id excluded");
    assert.ok(!selector.includes("user_api_key_field"), "secret class excluded");
  });
});

describe("design grab payload capture", () => {
  it("captures selector, readable path, style subset and text", () => {
    const { documentElement, body, save } = fixture();
    const grab = makeContext(documentElement, body);
    const payload = grab._extract(save);
    assert.equal(payload.selector, "button#saveBtn");
    assert.equal(payload.tagName, "button");
    assert.equal(payload.textSnippet, "Save");
    assert.equal(payload.readablePath, '.app > div[role="toolbar"] > #saveBtn');
    // Style subset: kebab-case lookups against the fixture styles.
    assert.equal(payload.styles.display, "inline-block");
    assert.equal(payload.styles.backgroundColor, "#1f6feb");
    assert.equal(payload.styles.fontSize, "13px");
    // Ancestor path climbs to the toolbar with its role.
    assert.deepEqual(JSON.parse(JSON.stringify(payload.ancestorPath)), ["div[role=toolbar]", "div", "body"]);
    assert.equal(payload.readablePath, '.app > div[role="toolbar"] > #saveBtn');
  });

  it("uses aria-label in the readable path when no id exists", () => {
    const { documentElement, body, labeled } = fixture();
    const grab = makeContext(documentElement, body);
    const payload = grab._extract(labeled);
    // The readable path climbs at most to the stable-class parent.
    assert.equal(payload.readablePath, '.app > div[aria-label="Session panel"]');
  });

  it("nearby text collects bounded sibling snippets", () => {
    const { documentElement, body, save } = fixture();
    const grab = makeContext(documentElement, body);
    const payload = grab._extract(save);
    assert.deepEqual(JSON.parse(JSON.stringify(payload.nearbyText)), ["Cancel", "Ghost"]);
  });
});

describe("design grab overlay lifecycle", () => {
  it("start and stop manage the overlay host and active flag", () => {
    const { documentElement, body } = fixture();
    const grab = makeContext(documentElement, body);
    assert.equal(grab.isActive(), false);
    grab.start();
    assert.equal(grab.isActive(), true);
    const host = documentElement.childNodes.find(
      (n) => n.nodeType === 1 && n.id === "herdr-design-grab-host",
    );
    assert.ok(host, "overlay host appended to documentElement");
    grab.stop();
    assert.equal(grab.isActive(), false);
  });

  it("start twice keeps one overlay; Escape cancels without a payload", () => {
    const { documentElement, body } = fixture();
    const grab = makeContext(documentElement, body);
    grab.start();
    grab.start();
    const hosts = documentElement.childNodes.filter(
      (n) => n.nodeType === 1 && n.id === "herdr-design-grab-host",
    );
    assert.equal(hosts.length, 1, "no duplicate overlays");
    grab.stop();
    assert.equal(grab.captured(), null);
  });
});

describe("design grab prompt card delivery", () => {
  it("appends the grab summary to an open prompt card input", () => {
    const { documentElement, body, save } = fixture();
    const grab = makeContext(documentElement, body);
    const payload = grab._extract(save);
    const input = el("input", { id: "promptCardInput" });
    documentElement.childNodes.push(input);
    assert.ok(grab.deliverToPromptCard(payload));
    assert.equal(input.value, "[grab] button button#saveBtn | Save");
  });

  it("returns false when no prompt card input exists", () => {
    const { documentElement, body, save } = fixture();
    const grab = makeContext(documentElement, body);
    const payload = grab._extract(save);
    assert.equal(grab.deliverToPromptCard(payload), false);
  });
});
