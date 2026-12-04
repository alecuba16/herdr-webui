import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));

function loadGraphModule() {
  const source = readFileSync(path.join(here, "log_graph_svg.js"), "utf8");
  const context = { globalThis: {} };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.HerdrGitLogGraph;
}

const lane1 = "var(--git-log-lane-1, #7dd3fc)";

test("linear history walks one lane and inherits the HEAD color", () => {
  const graph = loadGraphModule();
  const rows = [
    { hash: "h1", parents: ["h2"], labels: ["HEAD -> feat"] },
    { hash: "h2", parents: ["h3"], labels: [] },
    { hash: "h3", parents: [], labels: [] },
  ];
  const viewModels = graph.buildGraphViewModels(rows, "main");
  assert.equal(viewModels.length, 3);
  // The tip row carries the ref-label color; its lane is index 0.
  assert.equal(graph.itemLaneIndex(viewModels[0]), 0);
  assert.equal(graph.itemColor(viewModels[0]), "var(--git-log-current, #ef4444)");
  for (const model of viewModels.slice(1)) {
    assert.equal(graph.itemLaneIndex(model), 0);
  }
});

test("merge commits append side parents as new lanes with rotated colors", () => {
  const graph = loadGraphModule();
  const rows = [
    { hash: "m1", parents: ["a1", "b1"], labels: ["HEAD -> main"] },
    { hash: "a1", parents: ["r1"], labels: [] },
    { hash: "b1", parents: ["r1"], labels: [] },
    { hash: "r1", parents: [], labels: [] },
  ];
  const viewModels = graph.buildGraphViewModels(rows, "main");
  // After the merge the frontier holds both parents: first parent inherits
  // the label color on lane 0, side parent lands on a new lane.
  const mergeOutput = viewModels[0].outputSwimlanes;
  assert.equal(mergeOutput.length, 2);
  assert.equal(mergeOutput[0].id, "a1");
  assert.equal(mergeOutput[1].id, "b1");
  assert.equal(mergeOutput[0].color, "var(--git-log-current, #ef4444)");
  assert.equal(mergeOutput[1].color, lane1);
  // The merge row draws an arc plus horizontal pair for the side parent.
  const paths = graph.graphRowPaths(viewModels[0]);
  const sideParent = paths.find((entry) => entry.d.includes("A 11 11 0 0 1"));
  assert.ok(sideParent, "side parent arc drawn");
  assert.equal(sideParent.color, lane1);
});

test("lane index falls back to append position for an unseen commit", () => {
  const graph = loadGraphModule();
  const rows = [
    { hash: "h1", parents: ["h2"], labels: [] },
    { hash: "h2", parents: [], labels: [] },
  ];
  const [first] = graph.buildGraphViewModels(rows, "main");
  assert.equal(graph.itemLaneIndex(first), first.inputSwimlanes.length);
});

test("SVG row renders node glyphs and keeps the 24px swimlane height", () => {
  const graph = loadGraphModule();
  const rows = [
    { hash: "h1", parents: ["h2"], labels: ["HEAD -> main"] },
    { hash: "h2", parents: [], labels: [] },
  ];
  const [head, root] = graph.buildGraphViewModels(rows, "main");
  const headSvg = graph.renderGraphSvg(head);
  assert.ok(headSvg.includes(`height="24"`));
  // HEAD glyph: filled outer circle plus a panel center dot.
  assert.match(headSvg, /<circle cx="11" cy="12" r="6.5"/);
  assert.match(headSvg, /<circle cx="11" cy="12" r="1.5" fill="var\(--panel\)"/);
  // Pass-through lane: the only lane path is a short vertical to the node.
  assert.ok(headSvg.includes("M 11 0 V 12") || headSvg.includes("M 11 12 V 24"), "vertical lane path");
  const mergeSvg = graph.renderGraphSvg(root);
  assert.match(mergeSvg, /<circle cx="11" cy="12" r="3.5"/);
});

test("merge glyph is a ring with a panel inner hole", () => {
  const graph = loadGraphModule();
  const rows = [{ hash: "m1", parents: ["a1", "b1"], labels: [] }];
  const [merge] = graph.buildGraphViewModels(rows, "main");
  const svg = graph.renderGraphSvg(merge);
  assert.match(svg, /<circle cx="11" cy="12" r="4.5"/);
  assert.match(svg, /<circle cx="11" cy="12" r="2" fill="var\(--panel\)"/);
});

test("rows renderGraphs produces one SVG per commit row", () => {
  const graph = loadGraphModule();
  const rows = [
    { hash: "h1", parents: ["h2"], labels: [] },
    { hash: "h2", parents: [], labels: [] },
  ];
  const html = graph.renderGraphs(rows, "main");
  assert.equal((html.match(/<svg /g) || []).length, 2);
  assert.ok(html.includes("git-ui-log-cell-graph"));
});