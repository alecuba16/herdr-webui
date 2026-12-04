import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Diff tint tokens: both theme blocks in shared/tokens.css must define the
// alias hues and the six background/gutter/emphasis tints, and git_ui/diff.css
// must consume them instead of hardcoding hunk colors. A token defined in only
// one theme silently falls back to the wrong-theme hue in the other.

const ASSETS = fileURLToPath(new URL("./", import.meta.url));

function read(rel) {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

function themeBlock(css, selector) {
  const start = css.indexOf(selector + " {");
  assert.ok(start >= 0, `missing ${selector} block`);
  const open = css.indexOf("{", start);
  let depth = 1;
  let i = open + 1;
  while (depth > 0 && i < css.length) {
    if (css[i] === "{") depth++;
    if (css[i] === "}") depth--;
    i++;
  }
  return css.slice(open + 1, i - 1);
}

const DIFF_TOKENS = [
  "--diff-added",
  "--diff-removed",
  "--diff-added-bg",
  "--diff-added-gutter",
  "--diff-added-emphasis",
  "--diff-removed-bg",
  "--diff-removed-gutter",
  "--diff-removed-emphasis",
];

describe("diff tint tokens", () => {
  const tokensCss = read("./shared/tokens.css");

  it("defines every diff token in the dark root block", () => {
    const dark = themeBlock(tokensCss, ":root");
    for (const token of DIFF_TOKENS) {
      assert.match(dark, new RegExp(`${token}\\s*:`), `${token} missing in :root`);
    }
  });

  it("defines every diff token in the light body.light block", () => {
    const light = themeBlock(tokensCss, "body.light");
    for (const token of DIFF_TOKENS) {
      assert.match(light, new RegExp(`${token}\\s*:`), `${token} missing in body.light`);
    }
  });

  it("derives the tints from the alias hues with color-mix", () => {
    const dark = themeBlock(tokensCss, ":root");
    assert.match(dark, /--diff-added-bg: color-mix\(in srgb, var\(--diff-added\) 16%, transparent\)/);
    assert.match(dark, /--diff-removed-gutter: color-mix\(in srgb, var\(--diff-removed\) 32%, transparent\)/);
    const light = themeBlock(tokensCss, "body.light");
    assert.match(light, /--diff-added-bg: color-mix\(in srgb, var\(--diff-added\) 13%, transparent\)/);
    assert.match(light, /--diff-removed-gutter: color-mix\(in srgb, var\(--diff-removed\) 22%, transparent\)/);
  });

  it("retints git_ui/diff.css hunk rules onto the new tokens", () => {
    const diffCss = read("./desktop/git_ui/diff.css");
    assert.match(diffCss, /var\(--diff-added-bg\)/);
    assert.match(diffCss, /var\(--diff-removed-bg\)/);
    assert.match(diffCss, /var\(--diff-added-gutter\)/);
    assert.match(diffCss, /var\(--diff-removed-gutter\)/);
    assert.match(diffCss, /var\(--diff-added-emphasis\)/);
    assert.match(diffCss, /var\(--diff-removed-emphasis\)/);
    assert.doesNotMatch(
      diffCss,
      /var\(--git-diff-(add|del)\)/,
      "diff.css still references the old --git-diff-add/del vars"
    );
  });
});