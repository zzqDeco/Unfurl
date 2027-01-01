import { describe, expect, test } from "bun:test";
import {
  asFqn,
  type LayoutScene,
  type TransitionLineage,
} from "@unfurl/contracts";
import {
  classifyWheelGesture,
  computeBoundaryLinks,
  computeEdgeLabelAnchor,
  computeMinimapLayout,
  computePinchCamera,
  createSpring,
  createWheelGestureTracker,
  DEFAULT_EDGE_SAMPLES,
  findSpatialNeighbor,
  formatEdgeDisplayLabel,
  getCanvasPalette,
  isPointInMinimap,
  layoutEdgeLabels,
  MINIMAP_HEIGHT,
  MINIMAP_MARGIN,
  MINIMAP_WIDTH,
  minimapPointToCamera,
  normalizeOrthogonalPolyline,
  projectWorldRectToMinimap,
  renderSceneToSvg,
  resamplePolyline,
  resolveElementTone,
  resolveLodTier,
  retargetSpring,
  SceneAnimator,
  stepSpring,
} from "../src/core/index.ts";

function makeSimpleScene(
  mallExpanded: boolean,
): LayoutScene {
  const baseEl = {
    parentId: null,
    childIds: [asFqn("mall.api")],
    kind: "system",
    title: "Commerce Cloud",
    technology: null,
    description: null,
    tags: [],
    links: [],
    style: { shape: "rectangle" as const, color: "primary", border: "solid" as const },
  };
  const payEl = {
    ...baseEl,
    id: asFqn("pay"),
    childIds: [],
    title: "Payment",
  };
  const apiEl = {
    ...baseEl,
    id: asFqn("mall.api"),
    parentId: asFqn("mall"),
    childIds: [],
    title: "Order API",
  };
  const rel = {
    id: "r1",
    source: asFqn("mall.api"),
    target: asFqn("pay"),
    title: "Charge",
    technology: "HTTPS",
    kind: null,
    line: "solid" as const,
  };

  if (!mallExpanded) {
    return {
      direction: "RIGHT",
      bounds: { x: 0, y: 0, width: 600, height: 120 },
      orderedNodeIds: [asFqn("mall"), asFqn("pay")],
      nodes: {
        [asFqn("mall")]: {
          id: asFqn("mall"),
          parentId: null,
          mode: "collapsed",
          depth: 0,
          worldRect: { x: 20, y: 20, width: 220, height: 96 },
          localRect: { x: 20, y: 20, width: 220, height: 96 },
          headerHeight: 0,
          frontier: {
            id: asFqn("mall"),
            parentId: null,
            childIds: [],
            mode: "collapsed",
            depth: 0,
            hiddenDescendantCount: 1,
            internalRelationCount: 0,
            isSpotlighted: true,
            element: { ...baseEl, id: asFqn("mall") },
          },
        },
        [asFqn("pay")]: {
          id: asFqn("pay"),
          parentId: null,
          mode: "leaf",
          depth: 0,
          worldRect: { x: 360, y: 20, width: 220, height: 96 },
          localRect: { x: 360, y: 20, width: 220, height: 96 },
          headerHeight: 0,
          frontier: {
            id: asFqn("pay"),
            parentId: null,
            childIds: [],
            mode: "leaf",
            depth: 0,
            hiddenDescendantCount: 0,
            internalRelationCount: 0,
            isSpotlighted: true,
            element: payEl,
          },
        },
      },
      edges: [
        {
          id: "edge:mall->pay",
          source: asFqn("mall"),
          target: asFqn("pay"),
          points: [
            { x: 240, y: 68 },
            { x: 360, y: 68 },
          ],
          edge: {
            id: "edge:mall->pay",
            source: asFqn("mall"),
            target: asFqn("pay"),
            primaryLabel: "Charge",
            technology: "HTTPS",
            line: "solid",
            count: 1,
            atomicRelations: [rel],
            isSpotlighted: true,
          },
        },
      ],
    };
  }

  return {
    direction: "RIGHT",
    bounds: { x: 0, y: 0, width: 760, height: 220 },
    orderedNodeIds: [asFqn("mall"), asFqn("mall.api"), asFqn("pay")],
    nodes: {
      [asFqn("mall")]: {
        id: asFqn("mall"),
        parentId: null,
        mode: "container",
        depth: 0,
        worldRect: { x: 20, y: 20, width: 320, height: 180 },
        localRect: { x: 20, y: 20, width: 320, height: 180 },
        headerHeight: 36,
        frontier: {
          id: asFqn("mall"),
          parentId: null,
          childIds: [asFqn("mall.api")],
          mode: "container",
          depth: 0,
          hiddenDescendantCount: 0,
          internalRelationCount: 0,
          isSpotlighted: true,
          element: { ...baseEl, id: asFqn("mall") },
        },
      },
      [asFqn("mall.api")]: {
        id: asFqn("mall.api"),
        parentId: asFqn("mall"),
        mode: "leaf",
        depth: 1,
        worldRect: { x: 50, y: 74, width: 220, height: 96 },
        localRect: { x: 30, y: 54, width: 220, height: 96 },
        headerHeight: 0,
        frontier: {
          id: asFqn("mall.api"),
          parentId: asFqn("mall"),
          childIds: [],
          mode: "leaf",
          depth: 1,
          hiddenDescendantCount: 0,
          internalRelationCount: 0,
          isSpotlighted: true,
          element: apiEl,
        },
      },
      [asFqn("pay")]: {
        id: asFqn("pay"),
        parentId: null,
        mode: "leaf",
        depth: 0,
        worldRect: { x: 460, y: 60, width: 220, height: 96 },
        localRect: { x: 460, y: 60, width: 220, height: 96 },
        headerHeight: 0,
        frontier: {
          id: asFqn("pay"),
          parentId: null,
          childIds: [],
          mode: "leaf",
          depth: 0,
          hiddenDescendantCount: 0,
          internalRelationCount: 0,
          isSpotlighted: true,
          element: payEl,
        },
      },
    },
    edges: [
      {
        id: "edge:mall.api->pay",
        source: asFqn("mall.api"),
        target: asFqn("pay"),
        points: [
          { x: 270, y: 122 },
          { x: 380, y: 122 },
          { x: 380, y: 108 },
          { x: 460, y: 108 },
        ],
        edge: {
          id: "edge:mall.api->pay",
          source: asFqn("mall.api"),
          target: asFqn("pay"),
          primaryLabel: "Charge",
          technology: "HTTPS",
          line: "solid",
          count: 1,
          atomicRelations: [rel],
          isSpotlighted: true,
        },
      },
    ],
  };
}

describe("@unfurl/renderer headless core", () => {
  test("critically damped spring preserves velocity when retargeted mid-flight and settles", () => {
    const s = createSpring(0, 100);
    stepSpring(s, 26, 0.04);
    expect(s.pos).toBeGreaterThan(20);
    expect(s.vel).toBeGreaterThan(0);

    const midVel = s.vel;
    retargetSpring(s, 0);
    expect(s.vel).toBe(midVel);

    let active = true;
    for (let i = 0; i < 60 && active; i++) {
      active = stepSpring(s, 26, 1 / 60);
    }
    expect(active).toBe(false);
    expect(s.pos).toBe(0);
  });

  test("resamplePolyline produces exact equidistant sample count and LOD resolves 3 tiers", () => {
    const pts = resamplePolyline([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
    expect(pts.length).toBe(DEFAULT_EDGE_SAMPLES);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 100, y: 100 });

    expect(resolveLodTier(0.8)).toBe(0);
    expect(resolveLodTier(0.4)).toBe(1);
    expect(resolveLodTier(0.15)).toBe(2);
  });

  test("SceneAnimator interpolates node morph, edge unzip, and SpatialHitMap prioritizes actions > cards > edges > containers", () => {
    const animator = new SceneAnimator();
    const s0 = makeSimpleScene(false);
    const s1 = makeSimpleScene(true);

    const emptyLineage: TransitionLineage = {
      enteredFrom: new Map(),
      exitedInto: new Map(),
      edgeSplitFrom: new Map(),
      edgeMergedInto: new Map(),
    };
    animator.transitionTo(s0, emptyLineage, { panX: 0, panY: 0, zoom: 1 });

    // Check hit priority on collapsed unfurl badge
    const f0 = animator.buildFrame(1000, 600, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });
    const badgeHit = f0.hitMap.pick(220, 36, 1);
    expect(badgeHit).toEqual({
      type: "node-action",
      action: "unfurl",
      nodeId: asFqn("mall"),
    });

    // Unfurl with lineage: edge:mall.api->pay unzips from edge:mall->pay
    const lineage: TransitionLineage = {
      enteredFrom: new Map([[asFqn("mall.api"), asFqn("mall")]]),
      exitedInto: new Map(),
      edgeSplitFrom: new Map([["edge:mall.api->pay", "edge:mall->pay"]]),
      edgeMergedInto: new Map(),
    };
    animator.transitionTo(s1, lineage);

    // Mid-flight frame (~50ms): new edge has started moving from y=68 toward y=122
    animator.step(0.05);
    const mid = animator.buildFrame(1000, 600, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });
    const midEdge = mid.displayList.edges.find((e) => e.id === "edge:mall.api->pay");
    expect(midEdge).toBeDefined();
    expect(midEdge!.points[0]!.y).toBeGreaterThan(68);
    expect(midEdge!.points[0]!.y).toBeLessThan(122);

    // Step until settled
    for (let i = 0; i < 60; i++) {
      if (!animator.step(1 / 60)) break;
    }
    const settled = animator.buildFrame(1000, 600, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });

    // Inner card beats outer container body
    expect(settled.hitMap.pick(120, 110, 1)).toEqual({
      type: "node",
      nodeId: asFqn("mall.api"),
    });
    // Container header refurl button beats container body
    expect(settled.hitMap.pick(320, 36, 1)).toEqual({
      type: "node-action",
      action: "refurl",
      nodeId: asFqn("mall"),
    });
    // Empty space inside container hits container
    expect(settled.hitMap.pick(30, 180, 1)).toEqual({
      type: "container",
      nodeId: asFqn("mall"),
    });
    // Edge segment hits edge
    expect(settled.hitMap.pick(380, 115, 1)).toEqual({
      type: "edge",
      edgeId: "edge:mall.api->pay",
    });

    // Settled orthogonal edge preserves exact 90-degree bend vertices with zero diagonal beveling
    const settledEdge = settled.displayList.edges.find(
      (e) => e.id === "edge:mall.api->pay",
    );
    expect(settledEdge?.points).toEqual([
      { x: 270, y: 122 },
      { x: 380, y: 122 },
      { x: 380, y: 108 },
      { x: 460, y: 108 },
    ]);

    // Label anchor picks straight segment midpoint rather than a corner vertex
    const normalized = normalizeOrthogonalPolyline([
      { x: 0, y: 0 },
      { x: 100, y: 0.4 },
      { x: 100.3, y: 120 },
      { x: 112, y: 120 },
    ]);
    const anchor = computeEdgeLabelAnchor(normalized);
    expect(anchor).not.toEqual({ x: 100, y: 0 });
    expect(anchor).toEqual({ x: 100, y: 60 });
  });

  test("findSpatialNeighbor navigates left/right and steps from container header into children", () => {
    const s0 = makeSimpleScene(false);
    expect(findSpatialNeighbor(s0, null, "RIGHT")).toBeDefined();
    expect(findSpatialNeighbor(s0, asFqn("mall"), "RIGHT")).toBe(asFqn("pay"));
    expect(findSpatialNeighbor(s0, asFqn("pay"), "LEFT")).toBe(asFqn("mall"));

    const s1 = makeSimpleScene(true);
    // Container header anchor (52, 38) -> DOWN/RIGHT steps directly onto inner child mall.api (center 160, 122)
    expect(findSpatialNeighbor(s1, asFqn("mall"), "DOWN")).toBe(asFqn("mall.api"));
    expect(findSpatialNeighbor(s1, asFqn("mall.api"), "RIGHT")).toBe(asFqn("pay"));
  });

  test("SpatialHitMap hits exact L-bend labelAnchor and skips RBush rebuilds during settled camera pan/zoom", () => {
    const animator = new SceneAnimator();
    const s0 = makeSimpleScene(false);
    // Override edge with a wide 3-point L-bend below the cards whose corner is (460, 260)
    const lBendScene: LayoutScene = {
      ...s0,
      edges: [
        {
          ...s0.edges[0]!,
          points: [
            { x: 240, y: 260 },
            { x: 460, y: 260 },
            { x: 460, y: 500 },
          ],
        },
      ],
    };

    const emptyLineage: TransitionLineage = {
      enteredFrom: new Map(),
      exitedInto: new Map(),
      edgeSplitFrom: new Map(),
      edgeMergedInto: new Map(),
    };
    // Initial small viewport shows only the left card ('mall'), leaving 'pay' (x=360..580) off-screen
    animator.transitionTo(lBendScene, emptyLineage, { panX: 0, panY: 0, zoom: 1 });
    const f0 = animator.buildFrame(300, 400, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });
    const rebuildsAfterInitial = f0.hitMap.getRebuildCount();
    expect(rebuildsAfterInitial).toBe(1);

    // Horizontal segment (220px, weighted 1.25x for readable text) beats vertical (240px), so labelAnchor sits at (350, 260)
    const labelAnchor = computeEdgeLabelAnchor(lBendScene.edges[0]!.points);
    expect(labelAnchor).toEqual({ x: 350, y: 260 });
    // 12px above the horizontal segment (outside 9px wire tolerance) hits via labelAnchor capsule
    expect(f0.hitMap.pick(350, 248, 1)).toEqual({
      type: "edge",
      edgeId: "edge:mall->pay",
    });
    // 12px above the corner vertex (460, 260) in empty space must NOT false-hit (verifies corner-index bug is fixed)
    expect(f0.hitMap.pick(460, 248, 1)).toBeNull();
    // Empty space far from both segments and labelAnchor must NOT false-hit
    expect(f0.hitMap.pick(350, 380, 1)).toBeNull();

    // Pan camera across 30 settled frames without mutating nodes/edges -> ZERO RBush rebuilds
    for (let i = 1; i <= 30; i++) {
      animator.setCameraImmediate({ panX: -i * 10, panY: 0, zoom: 1 });
      animator.step(1 / 60);
      animator.buildFrame(300, 400, {
        hoveredNodeId: null,
        hoveredEdgeId: null,
        selectedNodeId: null,
        selectedEdgeId: null,
      });
    }
    expect(animator.getHitMap().getRebuildCount()).toBe(rebuildsAfterInitial);

    // Node 'pay' was off-screen in frame 0, yet world-space RBush still picks it accurately after panning
    expect(animator.getHitMap().pick(420, 60, 1)).toEqual({
      type: "node",
      nodeId: asFqn("pay"),
    });
  });

  test("renderSceneToSvg generates deterministic zero-DOM SVG with XML escaping, trace & diff badges, and themes", () => {
    const baseScene = makeSimpleScene(true);
    const mallNode = baseScene.nodes[asFqn("mall")]!;
    const apiNode = baseScene.nodes[asFqn("mall.api")]!;
    const payNode = baseScene.nodes[asFqn("pay")]!;
    const enrichedScene: LayoutScene = {
      ...baseScene,
      nodes: {
        [asFqn("mall")]: {
          ...mallNode,
          frontier: {
            ...mallNode.frontier,
            diffStatus: "modified",
            diffCounts: { added: 1, removed: 0, modified: 2 },
            element: {
              ...mallNode.frontier.element,
              title: "Commerce <Cloud> & Co.",
            },
          },
        },
        [asFqn("mall.api")]: {
          ...apiNode,
          frontier: {
            ...apiNode.frontier,
            traceRole: "on-path",
            hopDistance: 1,
            diffStatus: "added",
            element: {
              ...apiNode.frontier.element,
              style: {
                ...apiNode.frontier.element.style,
                shape: "cylinder",
              },
            },
          },
        },
        [asFqn("pay")]: {
          ...payNode,
          frontier: {
            ...payNode.frontier,
            traceRole: "downstream",
            hopDistance: 2,
            element: {
              ...payNode.frontier.element,
              style: {
                ...payNode.frontier.element.style,
                shape: "person",
              },
            },
          },
        },
      },
      edges: [
        {
          ...baseScene.edges[0]!,
          edge: {
            ...baseScene.edges[0]!.edge,
            primaryLabel: "Charge <USD>",
            traceRole: "on-path",
            diffStatus: "added",
          },
        },
      ],
    };

    const darkSvg = renderSceneToSvg(enrichedScene, {
      theme: "dark",
      title: "Architecture <Test> & Diff",
    });
    expect(darkSvg.startsWith("<svg ")).toBe(true);
    expect(darkSvg.endsWith("</svg>")).toBe(true);
    // XML escaping verified
    expect(darkSvg).toContain("Commerce &lt;Cloud&gt; &amp; Co.");
    expect(darkSvg).toContain("Charge &lt;USD&gt;");
    expect(darkSvg).toContain("<title>Architecture &lt;Test&gt; &amp; Diff</title>");
    // Dark background + diff/trace semantics
    expect(darkSvg).toContain("#111214");
    expect(darkSvg).toContain("#2");
    expect(darkSvg).toContain(">+<");

    // Collapsed card displays rolled-up diffCounts badge (+1 ~2)
    const collapsedBase = makeSimpleScene(false);
    const collapsedMall = collapsedBase.nodes[asFqn("mall")]!;
    const collapsedSvg = renderSceneToSvg({
      ...collapsedBase,
      nodes: {
        ...collapsedBase.nodes,
        [asFqn("mall")]: {
          ...collapsedMall,
          frontier: {
            ...collapsedMall.frontier,
            diffCounts: { added: 1, removed: 0, modified: 2 },
          },
        },
      },
    });
    expect(collapsedSvg).toContain("+1 ~2");

    // Light theme switches palette cleanly
    const lightSvg = renderSceneToSvg(enrichedScene, { theme: "light" });
    expect(lightSvg).toContain("#F8F8F6");
    expect(lightSvg).not.toContain("#111214");

    // Empty scene produces a valid fallback SVG
    const emptyScene: LayoutScene = {
      direction: "RIGHT",
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      orderedNodeIds: [],
      nodes: {},
      edges: [],
    };
    const emptySvg = renderSceneToSvg(emptyScene);
    expect(emptySvg.startsWith("<svg ")).toBe(true);
    expect(emptySvg.endsWith("</svg>")).toBe(true);
  });

  test("layoutEdgeLabels staggers parallel horizontal edges, avoids node cards, degrades tight bundles to ×N, and reveals full text on hover", () => {
    const baseScene = makeSimpleScene(false);
    const mallRect = baseScene.nodes[asFqn("mall")]!.worldRect; // x: 20..240, y: 20..116
    const payRect = baseScene.nodes[asFqn("pay")]!.worldRect; // x: 360..580, y: 20..116

    // Strip redundant (+N) suffix when prepending ×N
    expect(formatEdgeDisplayLabel("单次无重放调用远程 MCP 工具 (+3)", 4)).toBe(
      "×4 单次无重放调用远程 MCP 工具",
    );

    const makeEdge = (
      id: string,
      points: Array<{ x: number; y: number }>,
      primaryLabel: string,
      count: number,
      isHovered = false,
    ) => ({
      id,
      points,
      opacity: 1,
      isSpotlighted: true,
      isHovered,
      edge: {
        id,
        source: asFqn("mall"),
        target: asFqn("pay"),
        primaryLabel,
        technology: null,
        line: "solid" as const,
        count,
        atomicRelations: [],
        isSpotlighted: true,
      },
    });

    // 1. Two tightly spaced parallel horizontal wires (10px apart vertically) stagger horizontally so boxes never overlap
    const parallelResolved = layoutEdgeLabels(
      [],
      [
        makeEdge(
          "e1",
          [
            { x: 0, y: 100 },
            { x: 520, y: 100 },
          ],
          "Route storefront requests",
          3,
        ),
        makeEdge(
          "e2",
          [
            { x: 0, y: 110 },
            { x: 520, y: 110 },
          ],
          "Emit telemetry & audit",
          2,
        ),
      ],
      0,
      1,
    );
    const r1 = parallelResolved.get("e1")!;
    const r2 = parallelResolved.get("e2")!;
    expect(r1.mode).toBe("full");
    expect(r2.mode).toBe("full");
    expect(r1.anchor.x).not.toBeCloseTo(r2.anchor.x, 1);
    const b1 = r1.box!;
    const b2 = r2.box!;
    const overlap =
      b1.x < b2.x + b2.width &&
      b1.x + b1.width > b2.x &&
      b1.y < b2.y + b2.height &&
      b1.y + b1.height > b2.y;
    expect(overlap).toBe(false);

    // 2. Tight 80px gap between mall (right=240) and pay (left=320): long bundled edge degrades to compact `×4`,
    //    and a crowded single edge in the same gap suppresses at rest until hovered!
    const tightNodes = [
      {
        id: asFqn("mall"),
        mode: "collapsed" as const,
        rect: mallRect,
        headerHeight: 0,
        opacity: 1,
      },
      {
        id: asFqn("pay"),
        mode: "leaf" as const,
        rect: { ...payRect, x: 320 },
        headerHeight: 0,
        opacity: 1,
      },
    ];
    const tightEdges = [
      makeEdge(
        "tight-bundle",
        [
          { x: 240, y: 60 },
          { x: 320, y: 60 },
        ],
        "放行 /mcp 与 /mcp/:server 工具调用并校验权限 (+3)",
        4,
      ),
      makeEdge(
        "tight-single",
        [
          { x: 240, y: 68 },
          { x: 320, y: 68 },
        ],
        "单条很长的中文描述文案",
        1,
      ),
    ];
    const tightResting = layoutEdgeLabels(tightNodes, tightEdges, 0, 1);
    expect(tightResting.get("tight-bundle")?.mode).toBe("compact");
    expect(tightResting.get("tight-bundle")?.text).toBe("×4");
    expect(tightResting.get("tight-single")?.mode).toBe("hidden");

    // Hovering the suppressed single edge elevates it to full visible pill immediately
    const tightHovered = layoutEdgeLabels(
      tightNodes,
      [
        tightEdges[0]!,
        makeEdge(
          "tight-single",
          [
            { x: 240, y: 68 },
            { x: 320, y: 68 },
          ],
          "单条很长的中文描述文案",
          1,
          true,
        ),
      ],
      0,
      1,
    );
    expect(tightHovered.get("tight-single")?.mode).toBe("full");
    expect(tightHovered.get("tight-single")?.text).toContain("单条很长的中文描述文案");
  });

  test("headless minimap geometry computes bottom-left layout, auto-hides on compact viewports, projects nodes, and maps clicks to camera center", () => {
    const worldBounds = { x: 0, y: 0, width: 1200, height: 800 };
    const camera = { panX: 40, panY: 20, zoom: 1.25 };

    // Auto-hides on compact embedded widgets (< 520 x 340) or empty bounds
    expect(computeMinimapLayout(worldBounds, camera, 420, 280)).toBeNull();
    expect(computeMinimapLayout(undefined, camera, 1280, 720)).toBeNull();
    expect(
      computeMinimapLayout({ x: 0, y: 0, width: 0, height: 0 }, camera, 1280, 720),
    ).toBeNull();

    const layout = computeMinimapLayout(worldBounds, camera, 1280, 720);
    expect(layout).not.toBeNull();
    expect(layout!.panelRect).toEqual({
      x: MINIMAP_MARGIN,
      y: 720 - MINIMAP_HEIGHT - MINIMAP_MARGIN,
      width: MINIMAP_WIDTH,
      height: MINIMAP_HEIGHT,
    });

    // Hit detection inside vs outside the minimap panel
    expect(
      isPointInMinimap(
        layout,
        layout!.panelRect.x + 20,
        layout!.panelRect.y + 20,
      ),
    ).toBe(true);
    expect(isPointInMinimap(layout, 500, 100)).toBe(false);

    // Project a world card and round-trip clicking its projected center -> centers viewport on the card
    const targetCard = { x: 800, y: 500, width: 200, height: 100 };
    const miniRect = projectWorldRectToMinimap(layout!, targetCard);
    expect(miniRect.x).toBeGreaterThanOrEqual(layout!.contentRect.x);
    expect(miniRect.y).toBeGreaterThanOrEqual(layout!.contentRect.y);
    expect(miniRect.x + miniRect.width).toBeLessThanOrEqual(
      layout!.contentRect.x + layout!.contentRect.width + 0.5,
    );

    const clickX = miniRect.x + miniRect.width * 0.5;
    const clickY = miniRect.y + miniRect.height * 0.5;
    const nextCam = minimapPointToCamera(
      layout!,
      clickX,
      clickY,
      camera,
      1280,
      720,
    );
    expect(nextCam.zoom).toBe(camera.zoom);
    // World center of targetCard (900, 550) should map to screen center (640, 360)
    expect(900 * nextCam.zoom + nextCam.panX).toBeCloseTo(640, 3);
    expect(550 * nextCam.zoom + nextCam.panY).toBeCloseTo(360, 3);

    // SceneAnimator emits full non-culled minimapNodes + worldBounds even when cards are panned off-screen
    const animator = new SceneAnimator();
    const s1 = makeSimpleScene(true);
    animator.transitionTo(
      s1,
      {
        enteredFrom: new Map(),
        exitedInto: new Map(),
        edgeSplitFrom: new Map(),
        edgeMergedInto: new Map(),
      },
      { panX: -5000, panY: -5000, zoom: 1 },
    );
    const frame = animator.buildFrame(1280, 720, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: asFqn("pay"),
      selectedEdgeId: null,
    });
    expect(frame.displayList.nodes.length).toBe(0); // culled off-screen
    expect(frame.displayList.minimapNodes?.length).toBe(3); // full overview retained for radar
    expect(frame.displayList.worldBounds?.width).toBeGreaterThan(500);
    expect(
      frame.displayList.minimapNodes?.find((n) => n.id === asFqn("pay"))
        ?.isSelected,
    ).toBe(true);
  });

  test("classifyWheelGesture distinguishes Mac pure-vertical trackpad pan from discrete wheel zoom and computes exact two-finger pinch camera", () => {
    const tracker = createWheelGestureTracker();

    // 1. Pure-vertical Mac trackpad scroll (deltaX=0, small initial deltaY=8 -> fast momentum flick deltaY=84 16ms later):
    //    BOTH must remain smooth vertical PAN, never glitching into zoom!
    const tp1 = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: 8,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        timestampMs: 1000,
      },
      tracker,
    );
    expect(tp1).toEqual({ kind: "pan", dx: -0, dy: -8 });

    const tp2 = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: 84,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        timestampMs: 1016,
      },
      tracker,
    );
    expect(tp2).toEqual({ kind: "pan", dx: -0, dy: -84 });

    // 2. Cold physical mouse scroll notch (>180ms later, deltaX=0, integer deltaY=-120) -> zoom in
    const wheelPixel = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: -120,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        timestampMs: 2000,
      },
      tracker,
    );
    expect(wheelPixel.kind).toBe("zoom");
    if (wheelPixel.kind === "zoom") {
      expect(wheelPixel.factor).toBeGreaterThan(1.1);
    }

    // 3. Firefox/Windows line-mode mouse wheel (deltaMode=1) -> zoom; Shift+wheel -> horizontal pan
    const wheelLine = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: 3,
        deltaMode: 1,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        timestampMs: 2500,
      },
      tracker,
    );
    expect(wheelLine.kind).toBe("zoom");
    if (wheelLine.kind === "zoom") {
      expect(wheelLine.factor).toBeLessThan(1);
    }

    const shiftWheel = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: 100,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        timestampMs: 3000,
      },
      tracker,
    );
    expect(shiftWheel).toEqual({ kind: "pan", dx: -100, dy: 0 });

    // 4. Trackpad pinch (ctrlKey=true, small pixel deltaY=-6) -> responsive zoom in
    const pinch = classifyWheelGesture(
      {
        deltaX: 0,
        deltaY: -6,
        deltaMode: 0,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        timestampMs: 3100,
      },
      tracker,
    );
    expect(pinch.kind).toBe("zoom");
    if (pinch.kind === "zoom") {
      expect(pinch.factor).toBeGreaterThan(1.04);
    }

    // 5. Two-finger touch pinch doubling distance around (400, 300) pins the world focal point < 0.001px
    const startCam = { panX: 100, panY: 50, zoom: 0.8 };
    const worldMidX = (400 - startCam.panX) / startCam.zoom;
    const worldMidY = (300 - startCam.panY) / startCam.zoom;
    const pinched = computePinchCamera(
      { x: 350, y: 300 },
      { x: 450, y: 300 },
      { x: 300, y: 300 },
      { x: 500, y: 300 },
      startCam,
      0.08,
      2.8,
    );
    expect(pinched.zoom).toBeCloseTo(1.6, 5);
    expect(worldMidX * pinched.zoom + pinched.panX).toBeCloseTo(400, 3);
    expect(worldMidY * pinched.zoom + pinched.panY).toBeCloseTo(300, 3);
  });

  test("renders storage/bucket/document shapes, custom hex tones, border none, and obstacle-aware boundarySelfRelations in Canvas & SVG", () => {
    const darkPalette = getCanvasPalette("dark");
    expect(resolveElementTone(darkPalette, "#8B5CF6").accent).toBe("#8B5CF6");
    expect(resolveElementTone(darkPalette, "purple").accent).toBe("#A78BFA");
    expect(resolveElementTone(darkPalette, "not-a-color")).toBe(
      darkPalette.defaultTone,
    );

    const baseScene = makeSimpleScene(true);
    const mallNode = baseScene.nodes[asFqn("mall")]!;
    const apiNode = baseScene.nodes[asFqn("mall.api")]!;
    const payNode = baseScene.nodes[asFqn("pay")]!;

    const styledScene: LayoutScene = {
      ...baseScene,
      nodes: {
        [asFqn("mall")]: mallNode,
        [asFqn("mall.api")]: {
          ...apiNode,
          frontier: {
            ...apiNode.frontier,
            element: {
              ...apiNode.frontier.element,
              style: { shape: "storage", color: "#8B5CF6", border: "none" },
            },
          },
        },
        [asFqn("pay")]: {
          ...payNode,
          frontier: {
            ...payNode.frontier,
            element: {
              ...payNode.frontier.element,
              style: { shape: "bucket", color: "orange", border: "solid" },
            },
          },
        },
      },
      boundarySelfRelations: [
        {
          containerId: asFqn("mall"),
          descendantId: asFqn("mall.api"),
          direction: "down",
          relation: {
            id: "b1",
            source: asFqn("mall"),
            target: asFqn("mall.api"),
            title: "Health probe",
            technology: null,
            kind: null,
            line: "dashed",
          },
        },
      ],
    };

    const svg = renderSceneToSvg(styledScene, { theme: "dark" });
    expect(svg).toContain("#8B5CF6");
    expect(svg).toContain('stroke="none"');
    expect(svg).toContain("⤓1");
    expect(svg).toContain("data-boundary-link=");

    // Document shape renders cleanly too
    const docScene: LayoutScene = {
      ...styledScene,
      nodes: {
        ...styledScene.nodes,
        [asFqn("pay")]: {
          ...payNode,
          frontier: {
            ...payNode.frontier,
            element: {
              ...payNode.frontier.element,
              style: { shape: "document", color: "pink", border: "solid" },
            },
          },
        },
      },
    };
    expect(renderSceneToSvg(docScene, { theme: "light" })).toContain("#DB2777");

    // SceneAnimator emits boundaryLinks and highlights them when either endpoint is selected
    const animator = new SceneAnimator();
    animator.transitionTo(
      styledScene,
      {
        enteredFrom: new Map(),
        exitedInto: new Map(),
        edgeSplitFrom: new Map(),
        edgeMergedInto: new Map(),
      },
      { panX: 0, panY: 0, zoom: 1 },
    );
    const frame = animator.buildFrame(1000, 600, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: asFqn("mall"),
      selectedEdgeId: null,
    });
    expect(frame.displayList.boundaryLinks?.length).toBe(1);
    expect(frame.displayList.boundaryLinks?.[0]?.isHighlighted).toBe(true);
    expect(frame.displayList.boundaryLinks?.[0]?.isDockedStub).toBe(false);

    // When all 4 straight walls are blocked by sibling cards, computeBoundaryLinks falls back to a clean 14px docked stub
    const boxedLinks = computeBoundaryLinks(
      [
        {
          id: asFqn("c"),
          mode: "container",
          rect: { x: 0, y: 0, width: 600, height: 500 },
          headerHeight: 36,
          opacity: 1,
          isSpotlighted: true,
        },
        {
          id: asFqn("c.center"),
          mode: "leaf",
          rect: { x: 220, y: 200, width: 160, height: 80 },
          headerHeight: 0,
          opacity: 1,
          isSpotlighted: true,
        },
        {
          id: asFqn("c.top"),
          mode: "leaf",
          rect: { x: 200, y: 60, width: 200, height: 80 },
          headerHeight: 0,
          opacity: 1,
          isSpotlighted: true,
        },
        {
          id: asFqn("c.bottom"),
          mode: "leaf",
          rect: { x: 200, y: 340, width: 200, height: 80 },
          headerHeight: 0,
          opacity: 1,
          isSpotlighted: true,
        },
        {
          id: asFqn("c.left"),
          mode: "leaf",
          rect: { x: 20, y: 180, width: 140, height: 120 },
          headerHeight: 0,
          opacity: 1,
          isSpotlighted: true,
        },
        {
          id: asFqn("c.right"),
          mode: "leaf",
          rect: { x: 430, y: 180, width: 140, height: 120 },
          headerHeight: 0,
          opacity: 1,
          isSpotlighted: true,
        },
      ],
      [
        {
          containerId: asFqn("c"),
          descendantId: asFqn("c.center"),
          direction: "down",
          relation: {
            id: "b_boxed",
            source: asFqn("c"),
            target: asFqn("c.center"),
            title: "Boxed probe",
            technology: null,
            kind: null,
            line: "dashed",
          },
        },
      ],
    );
    expect(boxedLinks.length).toBe(1);
    expect(boxedLinks[0]?.isDockedStub).toBe(true);
    expect(boxedLinks[0]?.points[0]?.y).toBe(186);
    expect(boxedLinks[0]?.points[1]?.y).toBe(200);
  });
});
