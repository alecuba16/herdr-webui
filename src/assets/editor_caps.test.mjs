import { describe, it } from "node:test";
import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Byte caps ported from Orca (COPY-MAP medium 9). These tests drive the real
// editor.js IIFE in a vm with a minimal DOM, plus pure checks of the exported
// UTF-8 helpers. A 16 MiB string is fine in a test (only byte math runs on it,
// no per-line HTML) because the cap path replaces content before render.

const EDITOR_PATH = fileURLToPath(new URL("./shared/editor.js", import.meta.url));
const editorScript = new vm.Script(readFileSync(EDITOR_PATH, "utf8"), { filename: EDITOR_PATH });
const CORE_PATH = fileURLToPath(new URL("./shared/core.js", import.meta.url));
const coreScript = new vm.Script(readFileSync(CORE_PATH, "utf8"), { filename: CORE_PATH });

function loadEditor() {
  const document = {
    activeElement: null,
    createElement() { return { setAttribute() {}, appendChild() {} }; },
    querySelector() { return null; },
    body: { appendChild() {} },
  };
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    TextEncoder,
    TextDecoder,
    document,
    localStorage: { getItem() { return null; }, setItem() {} },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  coreScript.runInContext(ctx);
  editorScript.runInContext(ctx);
  return { ctx, HerdrEditor: ctx.window.HerdrEditor };
}

describe("editor byte caps helpers", () => {
  it("measures UTF-8 byte length, not UTF-16 units", () => {
    const { HerdrEditor } = loadEditor();
    equal(HerdrEditor.getUtf8ByteLength("abc"), 3);
    equal(HerdrEditor.getUtf8ByteLength("aé€"), 1 + 2 + 3);
  });

  it("cuts at a UTF-8 code point boundary, never mid sequence", () => {
    const { HerdrEditor } = loadEditor();
    // "€" is a 3 byte sequence; 4 bytes ends inside the second "€".
    const text = "ab€€cd";
    const cut = HerdrEditor.getUtf8ChunkEndIndex(text, 4);
    equal(cut.index, 2, "cut index lands between characters");
    equal(cut.bytes, 2, "byte count backs off to the boundary");
    equal(cut.truncated, true);
    const kept = text.slice(0, cut.index);
    equal(kept, "ab");
    equal(HerdrEditor.getUtf8ByteLength(kept) <= 4, true);
  });

  it("returns the whole string under the limit without truncation", () => {
    const { HerdrEditor } = loadEditor();
    const cut = HerdrEditor.getUtf8ChunkEndIndex("abc", 10);
    equal(cut.index, 3);
    equal(cut.truncated, false);
  });
});

describe("editor byte caps create() fallback", () => {
  it("flips oversized files to a truncated read-only preview with a notice", () => {
    const { ctx, HerdrEditor } = loadEditor();
    // 16 MiB cap: 16 * 1024 * 1024 bytes of ASCII plus one trailing
    // multibyte char so the truncation boundary check is real.
    const big = "x".repeat(16 * 1024 * 1024) + "é" + "tail";
    const parent = { innerHTML: "", querySelector() { return null; } };
    const opts = { parent, readonly: false, content: big, lineNumbers: true, path: "big.txt" };
    HerdrEditor.create(opts);
    ok(opts.readonly === true, "oversized file became read-only");
    ok(opts.lineNumbers === false, "numbered client preview disabled for the truncated blob");
    equal(opts.byteCapNotice.includes("editor cap"), true, "notice mentions the cap");
    equal(opts.content.length < big.length, true, "content was truncated");
    equal(opts.content.endsWith("x"), true, "truncation kept whole UTF-8 characters");
    equal(ctx.window.HerdrEditor.EDITOR_MAX_BYTES, 16 * 1024 * 1024);
  });

  it("truncated content respects the 600 KiB preview budget", () => {
    const { HerdrEditor } = loadEditor();
    // 2 bytes per char, so well past the 16 MiB cap while truncation must
    // still land on a whole character inside the 600 KiB preview budget.
    const big = "ü".repeat(10 * 1024 * 1024);
    const parent = { innerHTML: "", querySelector() { return null; } };
    const opts = { parent, readonly: false, content: big };
    HerdrEditor.create(opts);
    equal(HerdrEditor.EDITOR_TRUNCATED_PREVIEW_BYTES, 600 * 1024);
    ok(HerdrEditor.getUtf8ByteLength(opts.content) <= 600 * 1024, "kept prefix fits the preview budget");
  });

  it("leaves small files untouched and editable", () => {
    const { HerdrEditor } = loadEditor();
    const parent = { innerHTML: "", querySelector() { return null; } };
    const opts = { parent, readonly: false, content: "hello" };
    HerdrEditor.create(opts);
    equal(opts.content, "hello");
    equal(opts.readonly, false);
    equal(opts.byteCapNotice, undefined);
  });
});