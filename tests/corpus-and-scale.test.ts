import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  asFqn,
  type ArchModel,
  type AtomicRelation,
  type ElementSpec,
  type Fqn,
  type LayoutScene,
  type UnfurlState,
} from "../packages/contracts/src/index.ts";
import {
  C4LoaderError,
  loadArchModelFromSource,
  loadArchModelFromWorkspace,
  MAX_PRESET_EXPANDED_CONTAINERS,
} from "../packages/c4-loader/src/index.ts";
import { CompoundIncrementalLayouter } from "../packages/layout/src/index.ts";
import {
  computeEdgeUnfurlExpansion,
  computeSubtreeExpansion,
  diffFrontierLineage,
  MAX_EDGE_UNFURL_CONTAINERS,
  projectFrontier,
} from "../packages/projection/src/index.ts";
import { findSpatialNeighbor, SceneAnimator } from "../packages/renderer/src/core/index.ts";
import {
  MAX_HASH_CHARS,
  parseHashToUnfurlState,
  serializeUnfurlStateToHash,
} from "../packages/sdk/src/url-sync.ts";

const MODULAR_FIXTURE_DIR = join(
  import.meta.dir,
  "fixtures/modular-cloud-platform",
);
const CJK_GATEWAY_FILE = join(import.meta.dir, "fixtures/cjk-gateway/gateway.c4");

function assertValidSceneGeometry(scene: LayoutScene): void {
  expect(Number.isFinite(scene.bounds.x)).toBe(true);
  expect(Number.isFinite(scene.bounds.y)).toBe(true);
  expect(Number.isFinite(scene.bounds.width)).toBe(true);
  expect(Number.isFinite(scene.bounds.height)).toBe(true);

  for (const id of scene.orderedNodeIds) {
    const node = scene.nodes[id];
    expect(node).toBeDefined();
    const r = node!.worldRect;
    expect(Number.isFinite(r.x) && Number.isFinite(r.y)).toBe(true);
    expect(r.width).toBeGreaterThan(0);
    expect(r.height).toBeGreaterThan(0);

    if (node!.parentId) {
      const parent = scene.nodes[node!.parentId];
      expect(parent).toBeDefined();
      const pr = parent!.worldRect;
      // Every child must sit strictly inside its expanded parent container bounds
      expect(r.x).toBeGreaterThanOrEqual(pr.x - 1);
      expect(r.y).toBeGreaterThanOrEqual(pr.y - 1);
      expect(r.x + r.width).toBeLessThanOrEqual(pr.x + pr.width + 1);
      expect(r.y + r.height).toBeLessThanOrEqual(pr.y + pr.height + 1);
    }
  }

  for (const edge of scene.edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    for (const p of edge.points) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
  }
}

function generateLargeC4Source(
  systemCount: number,
  subsystemsPerSystem: number,
  servicesPerSubsystem: number,
): string {
  const lines: string[] = [
    "specification {",
    "  element actor { style { shape person } }",
    "  element system",
    "  element subsystem",
    "  element service",
    "  element db { style { shape cylinder } }",
    "  relationship async { line dashed }",
    "}",
    "model {",
    "  end_user = actor 'Enterprise User'",
  ];

  const leafFqns: string[] = [];
  for (let s = 0; s < systemCount; s++) {
    lines.push(`  sys_${s} = system 'System ${s}' {`);
    for (let sub = 0; sub < subsystemsPerSystem; sub++) {
      lines.push(`    sub_${sub} = subsystem 'Subsystem ${s}-${sub}' {`);
      for (let svc = 0; svc < servicesPerSubsystem; svc++) {
        const kind = svc === servicesPerSubsystem - 1 ? "db" : "service";
        const id = `svc_${svc}`;
        lines.push(`      ${id} = ${kind} 'Unit ${s}-${sub}-${svc}'`);
        leafFqns.push(`sys_${s}.sub_${sub}.${id}`);
      }
      lines.push("    }");
    }
    lines.push("  }");
  }

  // Wire dense intra-system and cross-system relations
  for (let i = 0; i < leafFqns.length; i++) {
    const src = leafFqns[i]!;
    const next = leafFqns[(i + 1) % leafFqns.length]!;
    const cross = leafFqns[(i + 17) % leafFqns.length]!;
    lines.push(`  ${src} -> ${next} 'Call ${i}'`);
    if (i % 2 === 0) {
      lines.push(`  ${src} -[async]-> ${cross} 'Event ${i}'`);
    }
  }
  lines.push(`  end_user -> ${leafFqns[0]} 'Ingress'`);
  lines.push("}");
  lines.push("views {");
  lines.push("  view index { title 'Overview'; include * }");
  lines.push("  view everything { title 'All Deep'; include ** }");
  lines.push("}");
  return lines.join("\n");
}

function buildEnterpriseScaleArchModel(): ArchModel {
  const baseStyle = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  const elements: Record<Fqn, ElementSpec> = {};
  const rootIds: Fqn[] = [];
  const relations: AtomicRelation[] = [];

  // 15 top-level systems x 10 subsystems x 9 leaf services = 15 + 150 + 1350 = 1515 elements
  const systemLeaves: Fqn[][] = [];
  for (let s = 0; s < 15; s++) {
    const sysId = asFqn(`sys_${s}`);
    rootIds.push(sysId);
    const subIds: Fqn[] = [];
    const leavesForSys: Fqn[] = [];
    for (let sub = 0; sub < 10; sub++) {
      const subId = asFqn(`sys_${s}.sub_${sub}`);
      subIds.push(subId);
      const leafIds: Fqn[] = [];
      for (let k = 0; k < 9; k++) {
        const leafId = asFqn(`sys_${s}.sub_${sub}.svc_${k}`);
        leafIds.push(leafId);
        leavesForSys.push(leafId);
        elements[leafId] = {
          id: leafId,
          parentId: subId,
          childIds: [],
          kind: k === 8 ? "database" : "service",
          title: `Service ${s}.${sub}.${k}`,
          technology: k === 8 ? "PostgreSQL" : "Go",
          description: `Handles workload shard ${s}-${sub}-${k}`,
          tags: [],
          links: [],
          style: { ...baseStyle, shape: k === 8 ? "cylinder" : "rectangle" },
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
  // Build ~3,500 realistic intra-system and cross-system relations
  for (let s = 0; s < 15; s++) {
    const srcLeaves = systemLeaves[s]!;
    const dstLeaves = systemLeaves[(s + 1) % 15]!;
    const dstLeaves2 = systemLeaves[(s + 3) % 15]!;
    for (let i = 0; i < srcLeaves.length; i++) {
      // Intra-system call
      relations.push({
        id: `rel_${relSeq++}`,
        source: srcLeaves[i]!,
        target: srcLeaves[(i + 1) % srcLeaves.length]!,
        title: "RPC",
        technology: "gRPC",
        kind: null,
        line: "solid",
      });
      // Cross-system call to next system
      relations.push({
        id: `rel_${relSeq++}`,
        source: srcLeaves[i]!,
        target: dstLeaves[i]!,
        title: "Sync",
        technology: "HTTPS",
        kind: null,
        line: "solid",
      });
      // Secondary async call
      if (i % 2 === 0) {
        relations.push({
          id: `rel_${relSeq++}`,
          source: srcLeaves[i]!,
          target: dstLeaves2[(i * 3) % dstLeaves2.length]!,
          title: "Event",
          technology: "Kafka",
          kind: "async",
          line: "dashed",
        });
      }
    }
  }

  // Add a mega-bundled edge between sys_0 and sys_1 carrying 250 relations across 10+10 subsystems
  // Plus deepen sys_0 -> sys_2 with 80+ distinct container paths by connecting sys_0 to all 14 other systems
  // For mega-edge testing between sys_0 and sys_1: already has 90 relations across 20 containers;
  // let's also add a dedicated deep tree on sys_13 -> sys_14 with 70 nested containers!
  const megaSrcLeaves: Fqn[] = [];
  const megaDstLeaves: Fqn[] = [];
  for (let i = 0; i < 40; i++) {
    const subA = asFqn(`sys_13.mega_a_${i}`);
    const leafA = asFqn(`sys_13.mega_a_${i}.worker`);
    elements[asFqn("sys_13")] = {
      ...elements[asFqn("sys_13")]!,
      childIds: [...elements[asFqn("sys_13")]!.childIds, subA],
    };
    elements[subA] = {
      id: subA,
      parentId: asFqn("sys_13"),
      childIds: [leafA],
      kind: "subsystem",
      title: `Mega A ${i}`,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    };
    elements[leafA] = {
      id: leafA,
      parentId: subA,
      childIds: [],
      kind: "service",
      title: `Worker A ${i}`,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    };
    megaSrcLeaves.push(leafA);

    const subB = asFqn(`sys_14.mega_b_${i}`);
    const leafB = asFqn(`sys_14.mega_b_${i}.worker`);
    elements[asFqn("sys_14")] = {
      ...elements[asFqn("sys_14")]!,
      childIds: [...elements[asFqn("sys_14")]!.childIds, subB],
    };
    elements[subB] = {
      id: subB,
      parentId: asFqn("sys_14"),
      childIds: [leafB],
      kind: "subsystem",
      title: `Mega B ${i}`,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    };
    elements[leafB] = {
      id: leafB,
      parentId: subB,
      childIds: [],
      kind: "service",
      title: `Worker B ${i}`,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    };
    megaDstLeaves.push(leafB);

    relations.push({
      id: `mega_rel_${i}`,
      source: leafA,
      target: leafB,
      title: `Mega call ${i}`,
      technology: "gRPC",
      kind: null,
      line: "solid",
    });
  }

  return {
    version: 1,
    elements,
    rootIds,
    relations,
    presets: [],
  };
}

describe(".c4 Corpus, Fuzz Matrix & Large-Scale Benchmarks", () => {
  test("1. loads multi-file modular .c4 workspace (directory & single-file entry) with cross-file extend, parallel mixed edges, and boundarySelfRelations", async () => {
    const dirModel = await loadArchModelFromWorkspace(MODULAR_FIXTURE_DIR);
    const singleFileEntryModel = await loadArchModelFromWorkspace(
      join(MODULAR_FIXTURE_DIR, "01-landscape.c4"),
    );

    // Multi-file sibling detection ensures passing 01-landscape.c4 loads the entire modular workspace
    expect(Object.keys(singleFileEntryModel.elements).sort()).toEqual(
      Object.keys(dirModel.elements).sort(),
    );
    expect(singleFileEntryModel.relations.length).toBe(dirModel.relations.length);

    // Cross-file `extend commerce_core` merged cleanly down to level 5
    expect(
      dirModel.elements[asFqn("commerce_core.checkout.pipeline.saga_coord.step_engine")],
    ).toBeDefined();
    expect(dirModel.elements[asFqn("web_portal")]?.style.shape).toBe("browser");
    expect(dirModel.elements[asFqn("mobile_client")]?.style.shape).toBe("mobile");
    expect(dirModel.elements[asFqn("analytics_lake.ingest_bus")]?.style.shape).toBe(
      "queue",
    );
    expect(dirModel.elements[asFqn("ledger_vault.journal_db")]?.style.shape).toBe(
      "cylinder",
    );

    // Dynamic view & deployment are cleanly filtered out; 4 element views remain
    expect(dirModel.presets.some((p) => p.id === "checkout_sequence")).toBe(false);
    expect(dirModel.presets.length).toBe(4);

    // Mixed solid + async parallel edges between commerce_core and risk_engine roll up deterministically as solid
    const collapsedFrontier = projectFrontier(dirModel, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const toRisk = collapsedFrontier.edges.find(
      (e) => e.id === "edge:commerce_core->risk_engine",
    );
    expect(toRisk?.count).toBe(2);
    expect(toRisk?.line).toBe("solid");

    // Expanding commerce_core captures the ancestor->descendant relation cleanly in boundarySelfRelations
    const expandedFrontier = projectFrontier(dirModel, {
      expandedIds: new Set([asFqn("commerce_core")]),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    expect(expandedFrontier.boundarySelfRelations.length).toBe(1);
    expect(expandedFrontier.boundarySelfRelations[0]?.containerId).toBe(
      asFqn("commerce_core"),
    );

    // Every preset view lays out and animates cleanly with valid finite geometry
    const layouter = new CompoundIncrementalLayouter();
    const animator = new SceneAnimator();
    let prevFrontier = null;
    let prevScene: LayoutScene | null = null;
    for (const preset of dirModel.presets) {
      const frontier = projectFrontier(dirModel, {
        expandedIds: new Set(preset.expandedIds),
        rootScope: preset.rootScope,
        spotlightId: null,
        direction: "RIGHT",
      });
      const scene = await layouter.layout(frontier, prevScene);
      assertValidSceneGeometry(scene);
      const lineage = diffFrontierLineage(dirModel, prevFrontier, frontier);
      animator.transitionTo(scene, lineage, { panX: 0, panY: 0, zoom: 1 });
      const { displayList } = animator.buildFrame(1440, 900, {
        hoveredNodeId: null,
        hoveredEdgeId: null,
        selectedNodeId: null,
        selectedEdgeId: null,
      });
      expect(displayList.nodes.length).toBeGreaterThan(0);
      prevFrontier = frontier;
      prevScene = scene;
    }
  });

  test("2. compiles and lays out 5-level CJK gateway corpus across 14+ views, deep L5 unfurl, and spatial navigation", async () => {
    const model = await loadArchModelFromWorkspace(CJK_GATEWAY_FILE);
    expect(Object.keys(model.elements).length).toBeGreaterThanOrEqual(40);
    // 14 declared views (plus LikeC4's implicit index view when no view is named 'index')
    expect(model.presets.length).toBeGreaterThanOrEqual(14);
    expect(
      model.elements[
        asFqn("gateway_core.plugin_runtime.auth_stage.rate_limiter.local_dict")
      ]?.style.shape,
    ).toBe("cylinder");

    const layouter = new CompoundIncrementalLayouter();

    // Test deep L5 unfurl along full chain down to local_dict
    const deepState: UnfurlState = {
      expandedIds: new Set([
        asFqn("gateway_core"),
        asFqn("gateway_core.plugin_runtime"),
        asFqn("gateway_core.plugin_runtime.auth_stage"),
        asFqn("gateway_core.plugin_runtime.auth_stage.rate_limiter"),
        asFqn("rule_board"),
      ]),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    };
    const deepFrontier = projectFrontier(model, deepState);
    const deepScene = await layouter.layout(deepFrontier, null);
    assertValidSceneGeometry(deepScene);
    expect(
      deepScene.nodes[
        asFqn("gateway_core.plugin_runtime.auth_stage.rate_limiter.local_dict")
      ],
    ).toBeDefined();

    // Spatial navigation moves cleanly across CJK containers and leaf cards
    const startId = asFqn("end_user");
    const rightOfUser = findSpatialNeighbor(deepScene, startId, "RIGHT");
    expect(rightOfUser).not.toBeNull();
    expect(rightOfUser).not.toBe(startId);

    // Spot-check multiple scoped presets
    let prevScene: LayoutScene | null = deepScene;
    for (const preset of [model.presets[0]!, model.presets[4]!, model.presets[6]!, model.presets[11]!]) {
      const f = projectFrontier(model, {
        expandedIds: new Set(preset.expandedIds),
        rootScope: preset.rootScope,
        spotlightId: null,
        direction: "RIGHT",
      });
      const scene = await layouter.layout(f, prevScene);
      assertValidSceneGeometry(scene);
      prevScene = scene;
    }
  });

  test("3. handles negative, malformed, empty, 8-level nested, cyclic graphs, and 2048-char URL hash cap", async () => {
    // Non-existent path -> C4LoaderError
    await expect(
      loadArchModelFromWorkspace("/nonexistent/path/to/does-not-exist.c4"),
    ).rejects.toBeInstanceOf(C4LoaderError);

    // Broken syntax with zero elements -> C4LoaderError
    await expect(
      loadArchModelFromSource("model { broken === ??? }"),
    ).rejects.toBeInstanceOf(C4LoaderError);

    // Empty model -> zero-node projection, layout, and animator frame
    const emptyModel = await loadArchModelFromSource(
      "specification { element system } model {}",
    );
    expect(Object.keys(emptyModel.elements).length).toBe(0);
    const layouter = new CompoundIncrementalLayouter();
    const emptyFrontier = projectFrontier(emptyModel, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const emptyScene = await layouter.layout(emptyFrontier, null);
    assertValidSceneGeometry(emptyScene);
    expect(emptyScene.bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });

    const animator = new SceneAnimator();
    animator.transitionTo(
      emptyScene,
      diffFrontierLineage(emptyModel, null, emptyFrontier),
      { panX: 0, panY: 0, zoom: 1 },
    );
    const emptyFrame = animator.buildFrame(800, 600, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });
    expect(emptyFrame.displayList.nodes.length).toBe(0);

    // 8-level Russian-doll nesting + 3-node cycle + self-loop + isolated island
    const deepFuzzSource = `
      specification { element node }
      model {
        l1 = node 'L1' {
          l2 = node 'L2' {
            l3 = node 'L3' {
              l4 = node 'L4' {
                l5 = node 'L5' {
                  l6 = node 'L6' {
                    l7 = node 'L7' {
                      l8 = node 'L8 Leaf'
                    }
                  }
                }
              }
            }
          }
        }
        cyc_a = node 'Cycle A'
        cyc_b = node 'Cycle B'
        cyc_c = node 'Cycle C'
        island = node 'Isolated Island'
        cyc_a -> cyc_b 'step 1'
        cyc_b -> cyc_c 'step 2'
        cyc_c -> cyc_a 'step 3'
        cyc_a -> cyc_a 'self loop'
        l1.l2.l3.l4.l5.l6.l7.l8 -> cyc_a 'deep escape'
      }
    `;
    const fuzzModel = await loadArchModelFromSource(deepFuzzSource);
    const allLevelsExpanded = new Set<Fqn>([
      asFqn("l1"),
      asFqn("l1.l2"),
      asFqn("l1.l2.l3"),
      asFqn("l1.l2.l3.l4"),
      asFqn("l1.l2.l3.l4.l5"),
      asFqn("l1.l2.l3.l4.l5.l6"),
      asFqn("l1.l2.l3.l4.l5.l6.l7"),
    ]);
    const fuzzFrontier = projectFrontier(fuzzModel, {
      expandedIds: allLevelsExpanded,
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const fuzzScene = await layouter.layout(fuzzFrontier, null);
    assertValidSceneGeometry(fuzzScene);
    expect(fuzzScene.nodes[asFqn("l1.l2.l3.l4.l5.l6.l7.l8")]).toBeDefined();
    expect(fuzzScene.nodes[asFqn("island")]).toBeDefined();

    // URL hash length guard on 300 long FQNs
    const hugeExpanded = new Set<Fqn>();
    for (let i = 0; i < 300; i++) {
      const depthPrefix = i < 10 ? `root_${i}` : `root_${i % 10}.sub_${i % 30}.nested_container_${i}`;
      hugeExpanded.add(asFqn(depthPrefix));
    }
    const hash = serializeUnfurlStateToHash({
      expandedIds: hugeExpanded,
      rootScope: null,
      spotlightId: null,
      direction: "DOWN",
    });
    expect(hash.length).toBeLessThanOrEqual(MAX_HASH_CHARS);
    const restored = parseHashToUnfurlState(hash);
    expect(restored.direction).toBe("DOWN");
    expect(restored.expandedIds.size).toBeGreaterThan(20);
    // Shallow root_0..root_9 were prioritized before deeper containers
    expect(restored.expandedIds.has(asFqn("root_0"))).toBe(true);
  });

  test("4. scales to 320-element compiled .c4 DSL and 1,500-element ArchModel with bounded fuses & zero-rebuild 120fps pan", async () => {
    // 4a. Real LikeC4 compilation of a 320+ element generated .c4 source (10 x 4 x 7 + containers + actor = 331 elements)
    const largeSource = generateLargeC4Source(10, 4, 7);
    const compiled = await loadArchModelFromSource(largeSource);
    expect(Object.keys(compiled.elements).length).toBeGreaterThanOrEqual(320);
    expect(compiled.relations.length).toBeGreaterThanOrEqual(420);

    // Preset expansion fuse caps `include **` cleanly at <= MAX_PRESET_EXPANDED_CONTAINERS
    const everythingPreset = compiled.presets.find((p) => p.id === "everything");
    expect(everythingPreset).toBeDefined();
    expect(everythingPreset!.expandedIds.length).toBeLessThanOrEqual(
      MAX_PRESET_EXPANDED_CONTAINERS,
    );

    // 4b. 1,500+ element, 3,400+ relation enterprise monolith projection & guardrail benchmark
    const monolith = buildEnterpriseScaleArchModel();
    expect(Object.keys(monolith.elements).length).toBeGreaterThanOrEqual(1500);
    expect(monolith.relations.length).toBeGreaterThanOrEqual(3300);

    const tProjStart = performance.now();
    const landscapeFrontier = projectFrontier(monolith, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const projElapsedMs = performance.now() - tProjStart;
    expect(projElapsedMs).toBeLessThan(80);
    expect(landscapeFrontier.orderedNodeIds.length).toBe(15);

    // Mega-edge unfurl between sys_13 and sys_14 (carries 80+ distinct container paths) must be capped <= 60
    const megaEdge = landscapeFrontier.edges.find(
      (e) => e.id === "edge:sys_13->sys_14",
    );
    expect(megaEdge).toBeDefined();
    expect(megaEdge!.count).toBeGreaterThanOrEqual(100);
    const cappedEdgeExpansion = computeEdgeUnfurlExpansion(
      monolith,
      new Set(),
      megaEdge!,
    );
    expect(cappedEdgeExpansion.size).toBeLessThanOrEqual(
      MAX_EDGE_UNFURL_CONTAINERS,
    );
    // Shallow top-level parents sys_13 & sys_14 are guaranteed to be expanded first
    expect(cappedEdgeExpansion.has(asFqn("sys_13"))).toBe(true);
    expect(cappedEdgeExpansion.has(asFqn("sys_14"))).toBe(true);

    // Subtree expansion guardrail stays bounded on 100-descendant system
    const subtreeExp = computeSubtreeExpansion(
      monolith,
      new Set(),
      asFqn("sys_0"),
      50,
    );
    expect(subtreeExp.size).toBeLessThanOrEqual(51);

    // 4c. Layout ~160 visible nodes / ~260 visible edges and benchmark 60 consecutive settled pan frames
    const expanded160 = new Set<Fqn>([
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
    const bigFrontier = projectFrontier(monolith, {
      expandedIds: expanded160,
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    expect(bigFrontier.orderedNodeIds.length).toBeGreaterThanOrEqual(140);

    const layouter = new CompoundIncrementalLayouter();
    const bigScene = await layouter.layout(bigFrontier, null);
    assertValidSceneGeometry(bigScene);

    const animator = new SceneAnimator();
    animator.transitionTo(
      bigScene,
      diffFrontierLineage(monolith, null, bigFrontier),
      { panX: 0, panY: 0, zoom: 1 },
    );

    // Frame 0 builds the world RBush once on a tight viewport that culls distant nodes
    const initialFrame = animator.buildFrame(600, 400, {
      hoveredNodeId: null,
      hoveredEdgeId: null,
      selectedNodeId: null,
      selectedEdgeId: null,
    });
    const rebuildsBeforePan = initialFrame.hitMap.getRebuildCount();
    expect(rebuildsBeforePan).toBe(1);

    // Find a node that is completely outside the initial 600x400 viewport
    const farNode = bigScene.orderedNodeIds
      .map((id) => bigScene.nodes[id]!)
      .find(
        (n) =>
          n.mode !== "container" &&
          (n.worldRect.x > 800 || n.worldRect.y > 600),
      );
    expect(farNode).toBeDefined();

    // Run 60 consecutive camera pan frames: assert ZERO RBush rebuilds & < 2ms/frame budget
    const tPanStart = performance.now();
    for (let i = 1; i <= 60; i++) {
      animator.setCameraImmediate({ panX: -i * 18, panY: -i * 8, zoom: 0.85 });
      animator.step(1 / 120);
      animator.buildFrame(600, 400, {
        hoveredNodeId: null,
        hoveredEdgeId: null,
        selectedNodeId: null,
        selectedEdgeId: null,
      });
    }
    const pan60Ms = performance.now() - tPanStart;

    expect(animator.getHitMap().getRebuildCount()).toBe(rebuildsBeforePan);
    expect(pan60Ms).toBeLessThan(120);

    // Off-screen node from frame 0 is accurately picked without a single RBush rebuild!
    const pickedFar = animator.getHitMap().pick(
      farNode!.worldRect.x + farNode!.worldRect.width * 0.5,
      farNode!.worldRect.y + farNode!.worldRect.height * 0.5,
      0.85,
    );
    expect(pickedFar).toEqual({
      type: "node",
      nodeId: farNode!.id,
    });
  }, 30_000);
});
