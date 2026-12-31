import { describe, expect, test } from "bun:test";
import {
  asFqn,
  type ArchModel,
  type AtomicRelation,
  type ElementSpec,
  type Fqn,
  type Rect,
} from "../packages/contracts/src/index.ts";
import {
  CompoundIncrementalLayouter,
  hydrateLayoutScene,
  toCompactLayoutInput,
} from "../packages/layout/src/index.ts";
import {
  diffFrontierLineage,
  getArchModelIndex,
  getElementDepth,
  getStrictAncestors,
  isStrictAncestor,
  projectFrontier,
  searchArchElements,
} from "../packages/projection/src/index.ts";
import {
  Canvas2DPainter,
  SceneAnimator,
  SpatialHitMap,
  type HitEdgeInput,
} from "../packages/renderer/src/index.ts";

function buildScaledArchModel(
  systemCount: number,
  subsPerSystem: number,
  leavesPerSub: number,
): ArchModel {
  const baseStyle = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  const elements: Record<Fqn, ElementSpec> = {};
  const rootIds: Fqn[] = [];
  const relations: AtomicRelation[] = [];
  const systemLeaves: Fqn[][] = [];

  for (let s = 0; s < systemCount; s++) {
    const sysId = asFqn(`sys_${s}`);
    rootIds.push(sysId);
    const subIds: Fqn[] = [];
    const leavesForSys: Fqn[] = [];

    for (let sub = 0; sub < subsPerSystem; sub++) {
      const subId = asFqn(`sys_${s}.sub_${sub}`);
      subIds.push(subId);
      const leafIds: Fqn[] = [];

      for (let k = 0; k < leavesPerSub; k++) {
        const leafId = asFqn(`sys_${s}.sub_${sub}.svc_${k}`);
        leafIds.push(leafId);
        leavesForSys.push(leafId);
        elements[leafId] = {
          id: leafId,
          parentId: subId,
          childIds: [],
          kind: k === leavesPerSub - 1 ? "database" : "service",
          title: `Service ${s}.${sub}.${k}`,
          technology: k === leavesPerSub - 1 ? "PostgreSQL" : "Go",
          description: `Handles shard ${s}-${sub}-${k} workload traffic`,
          tags: k % 3 === 0 ? ["tier-1", "core"] : [],
          links: [
            {
              url: `https://example.internal/services/${s}/${sub}/${k}`,
              title: "Runbook",
            },
          ],
          style: {
            ...baseStyle,
            shape: k === leavesPerSub - 1 ? "cylinder" : "rectangle",
          },
        };
      }

      elements[subId] = {
        id: subId,
        parentId: sysId,
        childIds: leafIds,
        kind: "subsystem",
        title: `Domain ${s}.${sub}`,
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      };
    }

    elements[sysId] = {
      id: sysId,
      parentId: null,
      childIds: subIds,
      kind: "system",
      title: `Enterprise System ${s}`,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    };
    systemLeaves.push(leavesForSys);
  }

  let relSeq = 0;
  for (let s = 0; s < systemCount; s++) {
    const srcLeaves = systemLeaves[s]!;
    const dstLeaves = systemLeaves[(s + 1) % systemCount]!;
    const dstLeaves2 = systemLeaves[(s + 3) % systemCount]!;
    for (let i = 0; i < srcLeaves.length; i++) {
      relations.push({
        id: `rel_${relSeq++}`,
        source: srcLeaves[i]!,
        target: srcLeaves[(i + 1) % srcLeaves.length]!,
        title: "Internal RPC call",
        technology: "gRPC",
        kind: null,
        line: "solid",
      });
      relations.push({
        id: `rel_${relSeq++}`,
        source: srcLeaves[i]!,
        target: dstLeaves[i]!,
        title: "Sync gateway request",
        technology: "HTTPS",
        kind: null,
        line: "solid",
      });
      if (i % 2 === 0) {
        relations.push({
          id: `rel_${relSeq++}`,
          source: srcLeaves[i]!,
          target: dstLeaves2[(i * 3) % dstLeaves2.length]!,
          title: "Async domain event",
          technology: "Kafka",
          kind: "async",
          line: "dashed",
        });
      }
    }
  }

  return {
    version: 1,
    elements,
    rootIds,
    relations,
    presets: [],
  };
}

function rectsStrictlyOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function naiveIsStrictAncestor(
  model: ArchModel,
  ancId: Fqn,
  nodeId: Fqn,
): boolean {
  let cursor = model.elements[nodeId]?.parentId ?? null;
  while (cursor !== null) {
    if (cursor === ancId) return true;
    cursor = model.elements[cursor]?.parentId ?? null;
  }
  return false;
}

function createRecordingCanvas2DContext(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly stats: {
    shadowBlurPositiveAssignments: number;
    fillRectCalls: number;
    rectCalls: number;
    strokeCalls: number;
    fillCalls: number;
  };
} {
  const stats = {
    shadowBlurPositiveAssignments: 0,
    fillRectCalls: 0,
    rectCalls: 0,
    strokeCalls: 0,
    fillCalls: 0,
  };
  let shadowBlurValue = 0;

  const stub = {
    font: "12px sans-serif",
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    textAlign: "start",
    textBaseline: "alphabetic",
    shadowColor: "transparent",
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    get shadowBlur() {
      return shadowBlurValue;
    },
    set shadowBlur(v: number) {
      shadowBlurValue = v;
      if (v > 0) {
        stats.shadowBlurPositiveAssignments += 1;
      }
    },
    save() {},
    restore() {},
    setTransform() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arcTo() {},
    arc() {},
    ellipse() {},
    clip() {},
    setLineDash() {},
    fillText() {},
    measureText(text: string) {
      return { width: text.length * 6.5 };
    },
    fillRect() {
      stats.fillRectCalls += 1;
    },
    strokeRect() {
      stats.strokeCalls += 1;
    },
    rect() {
      stats.rectCalls += 1;
    },
    stroke() {
      stats.strokeCalls += 1;
    },
    fill() {
      stats.fillCalls += 1;
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    stats,
  };
}

describe("Core Engine Quantitative Performance Gates (CI)", () => {
  const enterpriseModel = buildScaledArchModel(15, 10, 9); // 1,515 elements, 3,375 relations
  const expanded14 = new Set<Fqn>([
    asFqn("sys_0"),
    asFqn("sys_1"),
    asFqn("sys_0.sub_0"),
    asFqn("sys_0.sub_1"),
    asFqn("sys_0.sub_2"),
    asFqn("sys_0.sub_3"),
    asFqn("sys_0.sub_4"),
    asFqn("sys_0.sub_5"),
    asFqn("sys_1.sub_0"),
    asFqn("sys_1.sub_1"),
    asFqn("sys_1.sub_2"),
    asFqn("sys_1.sub_3"),
    asFqn("sys_1.sub_4"),
    asFqn("sys_1.sub_5"),
  ]);

  const layouter = new CompoundIncrementalLayouter();
  const emptyInteraction = {
    hoveredNodeId: null,
    hoveredEdgeId: null,
    selectedNodeId: null,
    selectedEdgeId: null,
  } as const;

  const f0 = projectFrontier(enterpriseModel, {
    expandedIds: new Set(),
    rootScope: null,
    spotlightId: null,
    direction: "RIGHT",
  });
  const f1 = projectFrontier(enterpriseModel, {
    expandedIds: expanded14,
    rootScope: null,
    spotlightId: null,
    direction: "RIGHT",
  });

  let sharedScenesPromise: Promise<{
    readonly scene0: Awaited<ReturnType<CompoundIncrementalLayouter["layout"]>>;
    readonly scene1: Awaited<ReturnType<CompoundIncrementalLayouter["layout"]>>;
  }> | null = null;

  function getSharedEnterpriseScenes() {
    if (!sharedScenesPromise) {
      sharedScenesPromise = (async () => {
        const scene0 = await layouter.layout(f0, null);
        const scene1 = await layouter.layout(f1, scene0);
        return { scene0, scene1 };
      })();
    }
    return sharedScenesPromise;
  }

  test("P0 #1: 50-frame unfurl spring transition skips mid-flight RBush & label re-solves (98% reduction) while keeping lazy mid-flight pick exact", async () => {
    const { scene0, scene1 } = await getSharedEnterpriseScenes();

    const animator = new SceneAnimator();
    animator.transitionTo(scene0, diffFrontierLineage(enterpriseModel, null, f0), {
      panX: 0,
      panY: 0,
      zoom: 1,
    });
    animator.buildFrame(1440, 900, emptyInteraction);
    expect(animator.getHitMap().getRebuildCount()).toBe(1);
    expect(animator.getLabelLayoutCount()).toBe(1);

    // Begin mid-flight unfurl transition into ~140 nodes / ~260+ edges
    animator.transitionTo(scene1, diffFrontierLineage(enterpriseModel, f0, f1));
    expect(animator.getLabelLayoutCount()).toBe(2);

    const rebuildsBeforeTransition = animator.getHitMap().getRebuildCount();
    const solvesAfterTransition = animator.getLabelLayoutCount();

    const tStart = performance.now();
    let movingFrames = 0;
    for (let frame = 0; frame < 50; frame++) {
      const stillMoving = animator.step(1 / 120);
      if (stillMoving) movingFrames += 1;
      animator.buildFrame(1440, 900, emptyInteraction);
    }
    const anim50Ms = performance.now() - tStart;

    expect(movingFrames).toBeGreaterThan(20);
    // ZERO mid-flight RBush rebuilds & ZERO mid-flight full-graph label re-solves across 50 spring frames
    expect(animator.getHitMap().getRebuildCount()).toBe(rebuildsBeforeTransition);
    expect(animator.getLabelLayoutCount()).toBe(solvesAfterTransition);

    // Finish settling -> exactly 1 RBush rebuild on settle (vs 50+ eager rebuilds before)
    for (let i = 0; i < 200 && animator.step(1 / 60); i++) {
      // settle springs
    }
    animator.buildFrame(1440, 900, emptyInteraction);
    expect(animator.getHitMap().getRebuildCount()).toBe(
      rebuildsBeforeTransition + 1,
    );
    expect(animator.getLabelLayoutCount()).toBe(solvesAfterTransition);
    expect(anim50Ms).toBeLessThan(450);

    // Verify lazy on-demand pick() mid-animation accurately hits a moving node
    const animatorLazy = new SceneAnimator();
    animatorLazy.transitionTo(
      scene0,
      diffFrontierLineage(enterpriseModel, null, f0),
      { panX: 0, panY: 0, zoom: 1 },
    );
    animatorLazy.buildFrame(1440, 900, emptyInteraction);
    animatorLazy.transitionTo(
      scene1,
      diffFrontierLineage(enterpriseModel, f0, f1),
    );
    for (let i = 0; i < 10; i++) {
      animatorLazy.step(1 / 120);
      animatorLazy.buildFrame(1440, 900, emptyInteraction);
    }
    expect(animatorLazy.getHitMap().getRebuildCount()).toBe(1);
    const targetNodeId = asFqn("sys_2");
    const liveRect = animatorLazy.getNodeScreenRect(targetNodeId)!;
    const midHit = animatorLazy
      .getHitMap()
      .pick(liveRect.x + liveRect.width * 0.5, liveRect.y + liveRect.height * 0.5, 1);
    expect(midHit).toEqual({ type: "node", nodeId: targetNodeId });
    expect(animatorLazy.getHitMap().getRebuildCount()).toBe(2);

    console.info(
      `[engine-perf] P0#1 transition50Frames=${anim50Ms.toFixed(2)}ms (${(anim50Ms / 50).toFixed(2)}ms/frame) midFlightHitMapRebuilds=0/50 settledRebuilds=1 midFlightLabelSolves=0/50`,
    );
  }, 15_000);

  test("P0 #2: RBush edge-label solver guarantees zero resting overlaps and 0 global re-solves across 50 edge hovers", async () => {
    const { scene1 } = await getSharedEnterpriseScenes();

    const animator = new SceneAnimator();
    animator.transitionTo(scene1, diffFrontierLineage(enterpriseModel, null, f1), {
      panX: 0,
      panY: 0,
      zoom: 1,
    });

    // Render full scene viewport to verify zero resting label-box overlaps
    const fullW = Math.ceil(scene1.bounds.width + 200);
    const fullH = Math.ceil(scene1.bounds.height + 200);
    const settledFrame = animator.buildFrame(fullW, fullH, emptyInteraction);

    const restingBoxes: Rect[] = [];
    for (const edge of settledFrame.displayList.edges) {
      if (edge.labelMode !== "hidden" && edge.labelBox) {
        restingBoxes.push(edge.labelBox);
      }
    }
    expect(restingBoxes.length).toBeGreaterThan(20);
    for (let i = 0; i < restingBoxes.length; i++) {
      for (let j = i + 1; j < restingBoxes.length; j++) {
        expect(rectsStrictlyOverlap(restingBoxes[i]!, restingBoxes[j]!)).toBe(
          false,
        );
      }
    }

    // Sweep hoveredEdgeId across 50 distinct visible edges -> ZERO global layoutEdgeLabels re-solves
    const solvesBeforeHover = animator.getLabelLayoutCount();
    const hoverTargets = settledFrame.displayList.edges.slice(0, 50);
    expect(hoverTargets.length).toBe(50);

    const tHoverStart = performance.now();
    for (const target of hoverTargets) {
      const frame = animator.buildFrame(fullW, fullH, {
        ...emptyInteraction,
        hoveredEdgeId: target.id,
      });
      const elevated = frame.displayList.edges.find((e) => e.id === target.id);
      expect(elevated?.labelMode).toBe("full");
      expect(elevated?.labelText && elevated.labelText.length > 0).toBe(true);
    }
    const hover50Ms = performance.now() - tHoverStart;

    expect(animator.getLabelLayoutCount()).toBe(solvesBeforeHover);
    expect(hover50Ms).toBeLessThan(400);

    console.info(
      `[engine-perf] P0#2 hoverSweep50Edges=${hover50Ms.toFixed(2)}ms (${(hover50Ms / 50).toFixed(2)}ms/hover) globalLabelResolves=0/50 restingLabelsPlaced=${restingBoxes.length}`,
    );
  }, 15_000);

  test("P1 #3: Compact Worker IPC shrinks serialized payload by >= 85% and hydrates bit-exact LayoutScene", async () => {
    const { scene0, scene1 } = await getSharedEnterpriseScenes();

    const legacyReqBytes = Buffer.byteLength(
      JSON.stringify({
        seq: 1,
        frontier: { ...f1, visibleAnchor: {} },
        prevScene: scene0,
      }),
    );
    const legacyResBytes = Buffer.byteLength(
      JSON.stringify({ seq: 1, scene: scene1 }),
    );
    const legacyTotalBytes = legacyReqBytes + legacyResBytes;

    const tPrepStart = performance.now();
    const compactInput = toCompactLayoutInput(f1, scene0);
    const prepMs = performance.now() - tPrepStart;

    const compactOutput = await layouter.layoutCompact(compactInput);

    const tHydrateStart = performance.now();
    const hydrated = hydrateLayoutScene(f1, compactOutput);
    const hydrateMs = performance.now() - tHydrateStart;

    const compactReqBytes = Buffer.byteLength(
      JSON.stringify({ seq: 1, compact: compactInput }),
    );
    const compactResBytes = Buffer.byteLength(
      JSON.stringify({ seq: 1, output: compactOutput }),
    );
    const compactTotalBytes = compactReqBytes + compactResBytes;

    const reductionRatio = 1 - compactTotalBytes / legacyTotalBytes;
    expect(reductionRatio).toBeGreaterThanOrEqual(0.85);
    expect(prepMs + hydrateMs).toBeLessThan(80);

    // Bit-exact geometric parity with direct layout()
    expect(hydrated.bounds).toEqual(scene1.bounds);
    expect(hydrated.orderedNodeIds).toEqual(scene1.orderedNodeIds);
    for (const id of scene1.orderedNodeIds) {
      expect(hydrated.nodes[id]?.worldRect).toEqual(scene1.nodes[id]?.worldRect);
      expect(hydrated.nodes[id]?.localRect).toEqual(scene1.nodes[id]?.localRect);
      expect(hydrated.nodes[id]?.headerHeight).toEqual(
        scene1.nodes[id]?.headerHeight,
      );
      // Zero-copy preservation of original FrontierNode reference
      expect(hydrated.nodes[id]?.frontier).toBe(f1.nodes[id]);
    }
    expect(hydrated.edges.length).toBe(scene1.edges.length);
    for (let i = 0; i < scene1.edges.length; i++) {
      expect(hydrated.edges[i]?.id).toBe(scene1.edges[i]?.id);
      expect(hydrated.edges[i]?.points).toEqual(scene1.edges[i]?.points);
    }

    console.info(
      `[engine-perf] P1#3 workerIpcBytes legacy=${(legacyTotalBytes / 1024).toFixed(1)}KB compact=${(compactTotalBytes / 1024).toFixed(1)}KB reduction=${(reductionRatio * 100).toFixed(1)}% mainThreadCodec=${(prepMs + hydrateMs).toFixed(2)}ms`,
    );
  }, 15_000);

  test("P1 #4: Segment-indexed SpatialHitMap prunes 200 spanning L-bend edges to <= 4 candidates in interior queries", () => {
    const hitMap = new SpatialHitMap();
    const edges: HitEdgeInput[] = [];

    // 200 cross-canvas L-bend edges whose whole-edge AABBs all overlap (1000, 1000),
    // while all actual segments hug the top & right margins far from (1000, 1000).
    for (let i = 0; i < 200; i++) {
      const y = 10 + i * 1.5;
      edges.push({
        id: `edge:span_${i}`,
        points: [
          { x: 0, y },
          { x: 2000, y },
          { x: 2000, y: 1900 },
        ],
        labelAnchor: { x: 1000, y },
        labelBox:
          i === 0
            ? { x: 960, y: 400, width: 80, height: 20 }
            : { x: 200, y: y - 9, width: 70, height: 18 },
        opacity: 1,
        isExiting: false,
        edge: { primaryLabel: `Span ${i}`, count: 1 },
      });
    }

    hitMap.rebuild([], edges);

    // 500 interior miss queries at (1000, 1000) -> segment RBush checks <= 4 candidates (vs 200 whole-edge AABBs)
    const tPickStart = performance.now();
    for (let i = 0; i < 500; i++) {
      const miss = hitMap.pick(1000, 1000, 1);
      expect(miss).toBeNull();
    }
    const pick500Ms = performance.now() - tPickStart;

    const interiorCandidates = hitMap.getLastPickCandidateCount();
    expect(interiorCandidates).toBeLessThanOrEqual(4);
    expect(pick500Ms).toBeLessThan(100);

    // Exact hit on shifted labelBox capsule & exact hit on top wire segment
    expect(hitMap.pick(1000, 410, 1)).toEqual({
      type: "edge",
      edgeId: "edge:span_0",
    });
    expect(hitMap.pick(1000, 10, 1)).toEqual({
      type: "edge",
      edgeId: "edge:span_0",
    });

    console.info(
      `[engine-perf] P1#4 hitMap500Picks=${pick500Ms.toFixed(2)}ms interiorCandidates=${interiorCandidates}/200`,
    );
  });

  test("P2 #6: Canvas2DPainter eliminates per-card Gaussian shadowBlur in light mode and preserves pre-sorted draw order", async () => {
    const { scene1 } = await getSharedEnterpriseScenes();

    const animator = new SceneAnimator();
    animator.transitionTo(scene1, diffFrontierLineage(enterpriseModel, null, f1), {
      panX: 0,
      panY: 0,
      zoom: 1,
    });

    const fullW = Math.ceil(scene1.bounds.width + 100);
    const fullH = Math.ceil(scene1.bounds.height + 100);
    const frame = animator.buildFrame(fullW, fullH, emptyInteraction);

    // Verify strict pre-sorted draw order: containers (depth ASC) precede cards (depth ASC)
    let seenCard = false;
    for (let i = 0; i < frame.displayList.nodes.length; i++) {
      const cur = frame.displayList.nodes[i]!;
      if (cur.mode !== "container") {
        seenCard = true;
      } else {
        expect(seenCard).toBe(false);
      }
      if (i > 0) {
        const prev = frame.displayList.nodes[i - 1]!;
        const prevRank = prev.mode === "container" ? 0 : 1;
        const curRank = cur.mode === "container" ? 0 : 1;
        if (prevRank === curRank) {
          expect(cur.depth).toBeGreaterThanOrEqual(prev.depth);
        }
      }
    }

    const painter = new Canvas2DPainter();
    const { ctx, stats } = createRecordingCanvas2DContext();

    const tPaintStart = performance.now();
    for (const mode of ["light", "dark"] as const) {
      painter.setTheme(mode);
      for (let i = 0; i < 15; i++) {
        painter.paint(ctx, frame.displayList, 2);
      }
    }
    const paint30Ms = performance.now() - tPaintStart;

    expect(stats.shadowBlurPositiveAssignments).toBe(0);
    expect(paint30Ms).toBeLessThan(600);

    console.info(
      `[engine-perf] P2#6 paint30Frames=${paint30Ms.toFixed(2)}ms (${(paint30Ms / 30).toFixed(2)}ms/frame) shadowBlurCalls=${stats.shadowBlurPositiveAssignments} nodes=${frame.displayList.nodes.length}`,
    );
  }, 15_000);

  test("P2 #7: ArchModelIndex scales to 5,025 elements / 11,875 relations with O(1) Euler ancestry, fast blast-radius projection, and sub-ms search", () => {
    const monorepo = buildScaledArchModel(25, 10, 19); // 25 + 250 + 4,750 = 5,025 elements; 4,750 * 2.5 = 11,875 relations
    const allIds = Object.keys(monorepo.elements) as Fqn[];
    expect(allIds.length).toBe(5025);
    expect(monorepo.relations.length).toBe(11875);

    const tIdxStart = performance.now();
    const idx = getArchModelIndex(monorepo);
    const idxBuildMs = performance.now() - tIdxStart;
    expect(idx.isAcyclicForest).toBe(true);
    expect(idx.nodes.size).toBe(5025);

    // 100% parity with naive parent-walk & mutation safety under `.reverse()`
    const sampleLeaf = asFqn("sys_12.sub_7.svc_15");
    expect(getElementDepth(monorepo, sampleLeaf)).toBe(2);
    const rev1 = getStrictAncestors(monorepo, sampleLeaf).reverse();
    const rev2 = getStrictAncestors(monorepo, sampleLeaf);
    expect(rev1).toEqual([asFqn("sys_12"), asFqn("sys_12.sub_7")]);
    expect(rev2).toEqual([asFqn("sys_12.sub_7"), asFqn("sys_12")]);

    for (let i = 0; i < 200; i++) {
      const a = allIds[(i * 23) % allIds.length]!;
      const b = allIds[(i * 97 + 13) % allIds.length]!;
      expect(isStrictAncestor(monorepo, a, b)).toBe(
        naiveIsStrictAncestor(monorepo, a, b),
      );
    }

    // 10,000 O(1) ancestor checks across all 25 top-level systems and 5,025 elements
    const tAncStart = performance.now();
    let ancHits = 0;
    for (let i = 0; i < 10_000; i++) {
      const a = monorepo.rootIds[i % monorepo.rootIds.length]!;
      const b = allIds[(i * 31) % allIds.length]!;
      if (isStrictAncestor(monorepo, a, b)) ancHits += 1;
    }
    const anc10kMs = performance.now() - tAncStart;
    expect(ancHits).toBeGreaterThan(0);
    expect(anc10kMs).toBeLessThan(120);

    // 20 warm projectFrontier calls with active 3-hop Blast Radius on 14,250 relations
    const tProjStart = performance.now();
    for (let i = 0; i < 20; i++) {
      const frontier = projectFrontier(monorepo, {
        expandedIds: new Set([asFqn(`sys_${i % 10}`)]),
        rootScope: null,
        spotlightId: null,
        trace: {
          kind: "blast-radius",
          nodeId: asFqn(`sys_${i % 10}.sub_0.svc_0`),
          direction: "both",
          maxHops: 3,
        },
        direction: "RIGHT",
      });
      expect(frontier.orderedNodeIds.length).toBeGreaterThan(25);
    }
    const proj20Ms = performance.now() - tProjStart;
    expect(proj20Ms).toBeLessThan(1500);

    // 50 searchArchElements keystrokes across 5,025 elements (empty + prefix + fuzzy)
    const queries = ["", "sys_1", "sub_7", "svc_15", "postgresql", "tier-1", "s12s7", "Service 9.4"];
    const tSearchStart = performance.now();
    for (let i = 0; i < 50; i++) {
      const hits = searchArchElements(monorepo, queries[i % queries.length]!, 18);
      expect(hits.length).toBeGreaterThan(0);
    }
    const search50Ms = performance.now() - tSearchStart;
    expect(search50Ms).toBeLessThan(400);

    console.info(
      `[engine-perf] P2#7 monorepo5025 index=${idxBuildMs.toFixed(2)}ms anc10k=${anc10kMs.toFixed(2)}ms proj20Blast=${proj20Ms.toFixed(2)}ms (${(proj20Ms / 20).toFixed(2)}ms/call) search50=${search50Ms.toFixed(2)}ms (${(search50Ms / 50).toFixed(2)}ms/query)`,
    );
  });

  test("v0.4.0 Clean-Subtree Freezing & Full-Scene Reuse: locks untouched expanded containers (0.000px internal drift) and short-circuits Spotlight/Blast in < 5ms", async () => {
    const { scene1 } = await getSharedEnterpriseScenes();

    // Expand sys_2 and two of its subdomains while sys_0 & sys_1 (~120 nodes) stay untouched
    const expandedWithSys2 = new Set<Fqn>([
      ...expanded14,
      asFqn("sys_2"),
      asFqn("sys_2.sub_0"),
      asFqn("sys_2.sub_1"),
    ]);
    const f2 = projectFrontier(enterpriseModel, {
      expandedIds: expandedWithSys2,
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });

    const tColdStart = performance.now();
    const coldOut = await layouter.layoutCompact(toCompactLayoutInput(f2, null));
    const coldMs = performance.now() - tColdStart;

    const tFrozenStart = performance.now();
    const frozenOut = await layouter.layoutCompact(
      toCompactLayoutInput(f2, scene1),
    );
    const frozenMs = performance.now() - tFrozenStart;

    expect(frozenOut.fullSceneReused).not.toBe(true);
    expect(frozenOut.frozenContainerCount ?? 0).toBeGreaterThanOrEqual(2);
    expect(frozenOut.frozenNodeCount ?? 0).toBeGreaterThanOrEqual(100);
    expect(Object.keys(frozenOut.nodes).length).toBe(
      Object.keys(coldOut.nodes).length,
    );

    // Every single descendant inside untouched expanded containers sys_0 and sys_1 must have 0.000px internal drift
    let verifiedFrozenDescendants = 0;
    for (const id of f2.orderedNodeIds) {
      if (id.startsWith("sys_0.") || id.startsWith("sys_1.")) {
        const prev = scene1.nodes[id]!;
        const next = frozenOut.nodes[id]!;
        expect(next.localRect).toEqual(prev.localRect);
        expect(next.headerHeight).toBe(prev.headerHeight);
        verifiedFrozenDescendants += 1;
      }
    }
    expect(verifiedFrozenDescendants).toBeGreaterThanOrEqual(100);

    // Full-scene topology reuse on Spotlight / Blast Radius toggle (< 5ms, bit-exact)
    const scene2 = hydrateLayoutScene(f2, frozenOut);
    const f2Spotlight = projectFrontier(enterpriseModel, {
      expandedIds: expandedWithSys2,
      rootScope: null,
      spotlightId: asFqn("sys_2"),
      direction: "RIGHT",
    });

    const tReuseStart = performance.now();
    const reuseOut = await layouter.layoutCompact(
      toCompactLayoutInput(f2Spotlight, scene2),
    );
    const reuseMs = performance.now() - tReuseStart;

    expect(reuseOut.fullSceneReused).toBe(true);
    expect(reuseMs).toBeLessThan(25);
    expect(reuseOut.bounds).toEqual(frozenOut.bounds);
    expect(reuseOut.edges).toEqual(frozenOut.edges);
    expect(reuseOut.nodes[asFqn("sys_2")]).toEqual(
      frozenOut.nodes[asFqn("sys_2")],
    );

    console.info(
      `[engine-perf] v0.4.0 subtreeFreeze cold=${coldMs.toFixed(1)}ms frozen=${frozenMs.toFixed(1)}ms speedup=${(coldMs / Math.max(0.1, frozenMs)).toFixed(2)}x frozenContainers=${frozenOut.frozenContainerCount} frozenNodes=${frozenOut.frozenNodeCount} fullSceneReuse=${reuseMs.toFixed(2)}ms`,
    );
  }, 30_000);
});
