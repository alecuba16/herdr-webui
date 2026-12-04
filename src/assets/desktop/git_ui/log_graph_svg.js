(function () {
  // Orca git-history-graph recipe: frontier lane assignment plus a
  // vanilla SVG row builder. Lanes come from %P parent hashes, never from
  // the ASCII --graph column, so branch lines survive ref reuse.
  const SWIMLANE_HEIGHT = 24;
  const SWIMLANE_WIDTH = 11;
  const SWIMLANE_CURVE_RADIUS = 5;
  const SWIMLANE_NODE_Y = SWIMLANE_HEIGHT / 2;
  const CIRCLE_RADIUS = 3.5;
  const CIRCLE_STROKE_WIDTH = 1.5;
  const LANE_COLORS = [
    "var(--git-log-lane-1, #7dd3fc)",
    "var(--git-log-lane-2, #c084fc)",
    "var(--git-log-lane-3, #fbbf24)",
    "var(--git-log-lane-4, #34d399)",
    "var(--git-log-lane-5, #fb7185)",
    "var(--git-log-lane-6, #a3e635)",
    "var(--git-log-lane-7, #f472b6)",
  ];

  function rotate(index, length) {
    return ((index % length) + length) % length;
  }

  function cloneNode(node) {
    return { id: node.id, color: node.color };
  }

  function labelColor(row, baseBranch) {
    // Head/base chip colors carry down the lane the way Orca inherits
    // ref-label colors, so the traceable red/blue runs survive.
    const labels = (row && row.labels) || [];
    for (const label of labels) {
      const normalized = normalizeLabel(label);
      if (normalized === "HEAD" || normalized.startsWith("HEAD -> ")) return "var(--git-log-current, #ef4444)";
    }
    const base = String(baseBranch || "master");
    for (const label of labels) {
      const normalized = normalizeLabel(label);
      if (normalized === base || normalized === `origin/${base}` || normalized === "main" || normalized === "origin/main" || normalized === "master" || normalized === "origin/master") return "var(--git-log-main, #3b82f6)";
    }
    return "";
  }

  function normalizeLabel(label) {
    return String(label || "")
      .replace(/^refs\/heads\//, "")
      .replace(/^refs\/remotes\//, "")
      .trim();
  }

  function resolveNodeColor(id, hasParents, inputSwimlanes, outputSwimlanes) {
    const inputIndex = inputSwimlanes.findIndex((node) => node.id === id);
    const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;
    // A root ends its own lane, so its output slot may belong to another history.
    if (!hasParents && inputIndex !== -1) return inputSwimlanes[inputIndex].color;
    if (outputSwimlanes[circleIndex]) return outputSwimlanes[circleIndex].color;
    if (inputSwimlanes[circleIndex]) return inputSwimlanes[circleIndex].color;
    return LANE_COLORS[0];
  }

  function parentColor(parentId, itemsById, baseBranch) {
    const parent = itemsById.get(parentId);
    return parent ? labelColor(parent, baseBranch) : "";
  }

  // Port of appendGitHistoryViewModels: the lane holding the commit is
  // replaced by its first parent (inheriting the ref color), extra parents
  // append as new lanes with rotated colors.
  function appendViewModels(items, state, itemsById, baseBranch) {
    const viewModels = [];
    for (const item of items) {
      const id = String(item.hash || "");
      const parentIds = (item.parents || []).map(String).filter(Boolean);
      const inputSwimlanes = state.frontier.map(cloneNode);
      const outputSwimlanes = [];
      const firstLabelColor = labelColor(item, baseBranch);
      let firstParentAdded = false;
      for (const node of inputSwimlanes) {
        if (node.id === id) {
          if (!firstParentAdded && parentIds.length) {
            outputSwimlanes.push({ id: parentIds[0], color: firstLabelColor || node.color });
            firstParentAdded = true;
          }
          continue;
        }
        outputSwimlanes.push(cloneNode(node));
      }
      for (let index = firstParentAdded ? 1 : 0; index < parentIds.length; index += 1) {
        let color = index === 0 ? firstLabelColor : parentColor(parentIds[index], itemsById, baseBranch);
        if (!color) {
          state.colorIndex = rotate(state.colorIndex + 1, LANE_COLORS.length);
          color = LANE_COLORS[state.colorIndex];
        }
        outputSwimlanes.push({ id: parentIds[index], color });
      }
      state.frontier = outputSwimlanes;
      viewModels.push({
        hash: id,
        parentIds,
        current: !!(item && (item.current || (item.labels || []).some((label) => {
          const normalized = normalizeLabel(label);
          return normalized === "HEAD" || normalized.startsWith("HEAD -> ");
        }))),
        inputSwimlanes,
        outputSwimlanes,
      });
    }
    return viewModels;
  }

  function buildGraphViewModels(rows, baseBranch) {
    // First-wins index: side-parent color lookups keep stable ordering.
    const itemsById = new Map();
    for (const row of rows) {
      const hash = String(row && row.hash || "");
      if (hash && !itemsById.has(hash)) itemsById.set(hash, row);
    }
    return appendViewModels(rows, { colorIndex: -1, frontier: [] }, itemsById, baseBranch);
  }

  function itemColor(viewModel) {
    return resolveNodeColor(viewModel.hash, viewModel.parentIds.length > 0, viewModel.inputSwimlanes, viewModel.outputSwimlanes);
  }

  function itemLaneIndex(viewModel) {
    const inputIndex = viewModel.inputSwimlanes.findIndex((node) => node.id === viewModel.hash);
    return inputIndex !== -1 ? inputIndex : viewModel.inputSwimlanes.length;
  }

  function findLastNodeIndex(nodes, id) {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      if (nodes[index].id === id) return index;
    }
    return -1;
  }

  function escapeXml(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // Port of GitHistoryGraphSvg path construction: straight verticals for
  // pass-through lanes, an arc join when the commit's lane shifts, merge
  // side parents drawn as arc + horizontal pairs.
  function graphRowPaths(viewModel) {
    const inputSwimlanes = viewModel.inputSwimlanes;
    const outputSwimlanes = viewModel.outputSwimlanes;
    const inputIndex = inputSwimlanes.findIndex((node) => node.id === viewModel.hash);
    const circleIndex = itemLaneIndex(viewModel);
    const paths = [];
    let outputSwimlaneIndex = 0;
    for (let index = 0; index < inputSwimlanes.length; index += 1) {
      const color = inputSwimlanes[index].color;
      if (inputSwimlanes[index].id === viewModel.hash) {
        if (index !== circleIndex) {
          paths.push({
            color,
            d: [
              `M ${SWIMLANE_WIDTH * (index + 1)} 0`,
              `A ${SWIMLANE_WIDTH} ${SWIMLANE_WIDTH} 0 0 1 ${SWIMLANE_WIDTH * index} ${SWIMLANE_NODE_Y}`,
              `H ${SWIMLANE_WIDTH * (circleIndex + 1)}`,
            ].join(" "),
          });
        } else if (viewModel.parentIds.length > 0) {
          outputSwimlaneIndex += 1;
        }
        continue;
      }
      if (
        outputSwimlaneIndex < outputSwimlanes.length &&
        inputSwimlanes[index].id === outputSwimlanes[outputSwimlaneIndex].id
      ) {
        if (index === outputSwimlaneIndex) {
          paths.push({ color, d: `M ${SWIMLANE_WIDTH * (index + 1)} 0 V ${SWIMLANE_HEIGHT}` });
        } else if (index !== outputSwimlaneIndex) {
          paths.push({
            color,
            d: [
              `M ${SWIMLANE_WIDTH * (index + 1)} 0`,
              "V 6",
              `A ${SWIMLANE_CURVE_RADIUS} ${SWIMLANE_CURVE_RADIUS} 0 0 1 ${SWIMLANE_WIDTH * (index + 1) - SWIMLANE_CURVE_RADIUS} ${SWIMLANE_HEIGHT / 2}`,
              `H ${SWIMLANE_WIDTH * (outputSwimlaneIndex + 1) + SWIMLANE_CURVE_RADIUS}`,
              `A ${SWIMLANE_CURVE_RADIUS} ${SWIMLANE_CURVE_RADIUS} 0 0 0 ${SWIMLANE_WIDTH * (outputSwimlaneIndex + 1)} ${SWIMLANE_HEIGHT / 2 + SWIMLANE_CURVE_RADIUS}`,
              `V ${SWIMLANE_HEIGHT}`,
            ].join(" "),
          });
        }
        outputSwimlaneIndex += 1;
      }
    }
    for (let index = 1; index < viewModel.parentIds.length; index += 1) {
      const parentId = viewModel.parentIds[index];
      const parentOutputIndex = findLastNodeIndex(outputSwimlanes, parentId);
      if (parentOutputIndex !== -1) {
        paths.push({
          color: outputSwimlanes[parentOutputIndex].color,
          d: [
            `M ${SWIMLANE_WIDTH * parentOutputIndex} ${SWIMLANE_HEIGHT / 2}`,
            `A ${SWIMLANE_WIDTH} ${SWIMLANE_WIDTH} 0 0 1 ${SWIMLANE_WIDTH * (parentOutputIndex + 1)} ${SWIMLANE_HEIGHT}`,
            `M ${SWIMLANE_WIDTH * parentOutputIndex} ${SWIMLANE_HEIGHT / 2}`,
            `H ${SWIMLANE_WIDTH * (circleIndex + 1)}`,
          ].join(" "),
        });
      }
    }
    const cx = SWIMLANE_WIDTH * (circleIndex + 1);
    if (inputIndex !== -1) {
      paths.push({
        color: inputSwimlanes[inputIndex].color,
        d: `M ${cx} 0 V ${SWIMLANE_HEIGHT / 2}`,
      });
    }
    if (viewModel.parentIds.length > 0) {
      paths.push({ color: itemColor(viewModel), d: `M ${cx} ${SWIMLANE_HEIGHT / 2} V ${SWIMLANE_HEIGHT}` });
    }
    return paths;
  }

  function graphNodeSvg(viewModel) {
    const circleIndex = itemLaneIndex(viewModel);
    const cx = SWIMLANE_WIDTH * (circleIndex + 1);
    const cy = SWIMLANE_NODE_Y;
    const color = itemColor(viewModel);
    const circle = (attrs) => `<circle ${Object.entries(attrs).map(([key, value]) => `${key}="${escapeXml(value)}"`).join(" ")}/>`;
    if (viewModel.current) {
      // HEAD glyph: filled outer ring plus a panel center dot.
      return circle({ cx, cy, r: CIRCLE_RADIUS + 3, fill: color, stroke: "var(--panel)", "stroke-width": CIRCLE_STROKE_WIDTH })
        + circle({ cx, cy, r: CIRCLE_STROKE_WIDTH, fill: "var(--panel)" });
    }
    if (viewModel.parentIds.length > 1) {
      // Merge glyph: ring with a panel inner hole.
      return circle({ cx, cy, r: CIRCLE_RADIUS + 1, fill: color })
        + circle({ cx, cy, r: CIRCLE_RADIUS - 1.5, fill: "var(--panel)" });
    }
    return circle({ cx, cy, r: CIRCLE_RADIUS, fill: color });
  }

  function renderGraphSvg(viewModel) {
    const paths = graphRowPaths(viewModel);
    const width = SWIMLANE_WIDTH * (Math.max(viewModel.inputSwimlanes.length, viewModel.outputSwimlanes.length, 1) + 1);
    const pathsHtml = paths
      .map((path) => `<path class="git-ui-log-graph-path" d="${escapeXml(path.d)}" stroke="${escapeXml(path.color)}" stroke-width="1" fill="none" stroke-linecap="round"/>`)
      .join("");
    return `<svg width="${width}" height="${SWIMLANE_HEIGHT}" viewBox="0 0 ${width} ${SWIMLANE_HEIGHT}" aria-hidden="true">${pathsHtml}${graphNodeSvg(viewModel)}</svg>`;
  }

  function renderGraphs(rows, baseBranch, esc) {
    const viewModels = buildGraphViewModels(rows, baseBranch);
    return viewModels.map((viewModel) => `<span class="git-ui-log-cell-graph git-ui-log-graph" aria-hidden="true">${renderGraphSvg(viewModel)}</span>`).join("");
  }

  globalThis.HerdrGitLogGraph = {
    SWIMLANE_HEIGHT,
    SWIMLANE_WIDTH,
    buildGraphViewModels,
    graphRowPaths,
    renderGraphSvg,
    renderGraphs,
    itemColor,
    itemLaneIndex,
  };
})();