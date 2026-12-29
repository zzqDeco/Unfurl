import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel, type UnfurlState } from "@unfurl/contracts";
import {
  computeArchDiff,
  computeAtomicTrace,
  computeEdgeUnfurlExpansion,
  computePathUnfurlExpansion,
  computeRevealNodeExpansion,
  diffFrontierLineage,
  getStrictAncestors,
  isStrictAncestor,
  projectFrontier,
  searchArchElements,
} from "../src/index.ts";

function buildFixtureModel(): ArchModel {
  const baseStyle = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  return {
    version: 1,
    rootIds: [asFqn("user"), asFqn("mall"), asFqn("pay")],
    elements: {
      [asFqn("user")]: {
        id: asFqn("user"),
        parentId: null,
        childIds: [],
        kind: "person",
        title: "Customer",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: { ...baseStyle, shape: "person" },
      },
      [asFqn("mall")]: {
        id: asFqn("mall"),
        parentId: null,
        childIds: [asFqn("mall.edge"), asFqn("mall.order")],
        kind: "system",
        title: "Commerce Cloud",
        technology: null,
        description: null,
        tags: ["core"],
        links: [],
        style: baseStyle,
      },
      [asFqn("mall.edge")]: {
        id: asFqn("mall.edge"),
        parentId: asFqn("mall"),
        childIds: [asFqn("mall.edge.gw")],
        kind: "subsystem",
        title: "Edge",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("mall.edge.gw")]: {
        id: asFqn("mall.edge.gw"),
        parentId: asFqn("mall.edge"),
        childIds: [],
        kind: "service",
        title: "API Gateway",
        technology: "Envoy",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("mall.order")]: {
        id: asFqn("mall.order"),
        parentId: asFqn("mall"),
        childIds: [asFqn("mall.order.saga"), asFqn("mall.order.db")],
        kind: "subsystem",
        title: "Order Domain",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("mall.order.saga")]: {
        id: asFqn("mall.order.saga"),
        parentId: asFqn("mall.order"),
        childIds: [],
        kind: "component",
        title: "Checkout Saga",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("mall.order.db")]: {
        id: asFqn("mall.order.db"),
        parentId: asFqn("mall.order"),
        childIds: [],
        kind: "database",
        title: "Orders PostgreSQL",
        technology: "PostgreSQL",
        description: null,
        tags: ["storage"],
        links: [],
        style: { ...baseStyle, shape: "cylinder" },
      },
      [asFqn("pay")]: {
        id: asFqn("pay"),
        parentId: null,
        childIds: [asFqn("pay.api"), asFqn("pay.webhook")],
        kind: "system",
        title: "Payment Clearing",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("pay.api")]: {
        id: asFqn("pay.api"),
        parentId: asFqn("pay"),
        childIds: [],
        kind: "service",
        title: "Checkout API",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("pay.webhook")]: {
        id: asFqn("pay.webhook"),
        parentId: asFqn("pay"),
        childIds: [],
        kind: "service",
        title: "Webhook Dispatcher",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
    },
    relations: [
      {
        id: "r1",
        source: asFqn("user"),
        target: asFqn("mall.edge.gw"),
        title: "HTTPS",
        technology: "TLS",
        kind: null,
        line: "solid",
      },
      {
        id: "r2",
        source: asFqn("mall.edge.gw"),
        target: asFqn("mall.order.saga"),
        title: "Create order",
        technology: "gRPC",
        kind: null,
        line: "solid",
      },
      {
        id: "r3",
        source: asFqn("mall.order.saga"),
        target: asFqn("mall.order.db"),
        title: "Persist state",
        technology: "SQL",
        kind: null,
        line: "solid",
      },
      {
        id: "r4",
        source: asFqn("mall.order.saga"),
        target: asFqn("pay.api"),
        title: "Create payment intent",
        technology: "HTTPS",
        kind: null,
        line: "solid",
      },
      {
        id: "r5",
        source: asFqn("mall.order.saga"),
        target: asFqn("pay.api"),
        title: "Capture payment",
        technology: "HTTPS",
        kind: null,
        line: "solid",
      },
      {
        id: "r6",
        source: asFqn("pay.webhook"),
        target: asFqn("mall.order.saga"),
        title: "Payment settled",
        technology: "Webhook",
        kind: "async",
        line: "dashed",
      },
      // Non-standard container-to-descendant edge to test cycle guard
      {
        id: "r_self",
        source: asFqn("mall"),
        target: asFqn("mall.order.saga"),
        title: "Config inject",
        technology: null,
        kind: null,
        line: "dotted",
      },
    ],
    presets: [],
  };
}

describe("@unfurl/projection", () => {
  test("rolls up leaf edges onto collapsed top-level systems and hides internal edges", () => {
    const model = buildFixtureModel();
    const state: UnfurlState = {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    };

    const g = projectFrontier(model, state);
    expect(g.orderedNodeIds).toEqual([
      asFqn("user"),
      asFqn("mall"),
      asFqn("pay"),
    ]);
    expect(g.nodes[asFqn("mall")]?.mode).toBe("collapsed");
    expect(g.nodes[asFqn("mall")]?.hiddenDescendantCount).toBe(5);
    // r2, r3, r_self all map to mall -> mall when mall is collapsed
    expect(g.nodes[asFqn("mall")]?.internalRelationCount).toBe(3);

    const mallToPay = g.edges.find(
      (e) => e.source === asFqn("mall") && e.target === asFqn("pay"),
    );
    expect(mallToPay?.count).toBe(2);
    expect(mallToPay?.primaryLabel).toBe("Create payment intent (+1)");

    const payToMall = g.edges.find(
      (e) => e.source === asFqn("pay") && e.target === asFqn("mall"),
    );
    expect(payToMall?.count).toBe(1);
    expect(payToMall?.line).toBe("dashed");
  });

  test("unfurling mall splits edges into children, guards ancestor-descendant edges, and tracks transition lineage", () => {
    const model = buildFixtureModel();
    const g0 = projectFrontier(model, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const g1 = projectFrontier(model, {
      expandedIds: new Set([asFqn("mall")]),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });

    expect(g1.nodes[asFqn("mall")]?.mode).toBe("container");
    expect(g1.nodes[asFqn("mall.edge")]?.mode).toBe("collapsed");
    expect(g1.nodes[asFqn("mall.order")]?.mode).toBe("collapsed");

    // Ancestor-descendant edge mall -> mall.order.saga is safely quarantined
    expect(g1.boundarySelfRelations.length).toBe(1);
    expect(g1.boundarySelfRelations[0]?.containerId).toBe(asFqn("mall"));

    const orderToPay = g1.edges.find(
      (e) => e.source === asFqn("mall.order") && e.target === asFqn("pay"),
    );
    expect(orderToPay?.count).toBe(2);

    // Lineage tracking for smooth animation
    const lineageForward = diffFrontierLineage(model, g0, g1);
    expect(lineageForward.enteredFrom.get(asFqn("mall.order"))).toBe(
      asFqn("mall"),
    );
    expect(lineageForward.edgeSplitFrom.get("edge:mall.order->pay")).toBe(
      "edge:mall->pay",
    );

    const lineageReverse = diffFrontierLineage(model, g1, g0);
    expect(lineageReverse.exitedInto.get(asFqn("mall.order"))).toBe(
      asFqn("mall"),
    );
    expect(lineageReverse.edgeMergedInto.get("edge:mall.order->pay")).toBe(
      "edge:mall->pay",
    );
  });

  test("computeEdgeUnfurlExpansion reveals minimal ancestor chains on both sides", () => {
    const model = buildFixtureModel();
    const g0 = projectFrontier(model, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const mallToPay = g0.edges.find((e) => e.id === "edge:mall->pay")!;

    const expanded = computeEdgeUnfurlExpansion(model, new Set(), mallToPay);
    expect([...expanded].sort()).toEqual([
      asFqn("mall"),
      asFqn("mall.order"),
      asFqn("pay"),
    ]);

    const gExpanded = projectFrontier(model, {
      expandedIds: expanded,
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    expect(
      gExpanded.edges.some(
        (e) =>
          e.source === asFqn("mall.order.saga") &&
          e.target === asFqn("pay.api"),
      ),
    ).toBe(true);
    // Unrelated sibling mall.edge stays collapsed!
    expect(gExpanded.nodes[asFqn("mall.edge")]?.mode).toBe("collapsed");
  });

  test("computeRevealNodeExpansion, Spotlight 1-hop, and searchArchElements work across hidden depths", () => {
    const model = buildFixtureModel();
    const hits = searchArchElements(model, "postgres");
    expect(hits[0]?.element.id).toBe(asFqn("mall.order.db"));

    const expanded = computeRevealNodeExpansion(
      model,
      new Set(),
      asFqn("mall.order.db"),
    );
    const g = projectFrontier(model, {
      expandedIds: expanded,
      rootScope: null,
      spotlightId: asFqn("mall.order.db"),
      direction: "RIGHT",
    });
    expect(g.nodes[asFqn("mall.order.db")]?.isSpotlighted).toBe(true);
    expect(g.nodes[asFqn("mall.order.saga")]?.isSpotlighted).toBe(true);
    // Unconnected top-level user & pay should be dimmed
    expect(g.nodes[asFqn("user")]?.isSpotlighted).toBe(false);
    expect(g.nodes[asFqn("pay")]?.isSpotlighted).toBe(false);
  });

  test("computeEdgeUnfurlExpansion enforces shallowest-first container fuse and hierarchy helpers resist cycles", () => {
    const model = buildFixtureModel();
    const g0 = projectFrontier(model, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const mallToPay = g0.edges.find((e) => e.id === "edge:mall->pay")!;

    // Cap at 2 newly expanded containers -> shallowest depth-0 containers ('mall', 'pay') win over depth-1 'mall.order'
    const capped = computeEdgeUnfurlExpansion(model, new Set(), mallToPay, undefined, 2);
    expect([...capped].sort()).toEqual([asFqn("mall"), asFqn("pay")]);

    // Synthetic malformed model with cyclic parentId must terminate cleanly
    const baseStyle = {
      shape: "rectangle" as const,
      color: "primary",
      border: "solid" as const,
    };
    const cyclicModel: ArchModel = {
      version: 1,
      rootIds: [],
      elements: {
        [asFqn("a")]: {
          id: asFqn("a"),
          parentId: asFqn("b"),
          childIds: [asFqn("b")],
          kind: "system",
          title: "A",
          technology: null,
          description: null,
          tags: [],
          links: [],
          style: baseStyle,
        },
        [asFqn("b")]: {
          id: asFqn("b"),
          parentId: asFqn("a"),
          childIds: [asFqn("a")],
          kind: "system",
          title: "B",
          technology: null,
          description: null,
          tags: [],
          links: [],
          style: baseStyle,
        },
      },
      relations: [],
      presets: [],
    };

    expect(getStrictAncestors(cyclicModel, asFqn("a")).length).toBeGreaterThan(0);
    expect(isStrictAncestor(cyclicModel, asFqn("c"), asFqn("a"))).toBe(false);
  });

  test("computeAtomicTrace rejects false transitive paths through collapsed containers and Path Unfurl expands only real call chains", () => {
    const baseStyle = {
      shape: "rectangle" as const,
      color: "primary",
      border: "solid" as const,
    };
    const mk = (id: string, parentId: string | null, childIds: string[] = []) => ({
      id: asFqn(id),
      parentId: parentId ? asFqn(parentId) : null,
      childIds: childIds.map(asFqn),
      kind: childIds.length > 0 ? "system" : "service",
      title: id,
      technology: null,
      description: null,
      tags: [],
      links: [],
      style: baseStyle,
    });

    // A -> X.c1, X.c2 -> B (c1 and c2 are NOT connected inside X!), plus real chain A -> Y.relay -> B
    const model: ArchModel = {
      version: 1,
      rootIds: [asFqn("a"), asFqn("x"), asFqn("y"), asFqn("b")],
      elements: {
        [asFqn("a")]: mk("a", null),
        [asFqn("x")]: mk("x", null, ["x.c1", "x.c2"]),
        [asFqn("x.c1")]: mk("x.c1", "x"),
        [asFqn("x.c2")]: mk("x.c2", "x"),
        [asFqn("y")]: mk("y", null, ["y.relay"]),
        [asFqn("y.relay")]: mk("y.relay", "y"),
        [asFqn("b")]: mk("b", null),
      },
      relations: [
        { id: "r1", source: asFqn("a"), target: asFqn("x.c1"), title: "in", technology: null, kind: null, line: "solid" },
        { id: "r2", source: asFqn("x.c2"), target: asFqn("b"), title: "out", technology: null, kind: null, line: "solid" },
        { id: "r3", source: asFqn("a"), target: asFqn("y.relay"), title: "hop1", technology: null, kind: null, line: "solid" },
        { id: "r4", source: asFqn("y.relay"), target: asFqn("b"), title: "hop2", technology: null, kind: null, line: "solid" },
      ],
      presets: [],
    };

    const trace = computeAtomicTrace(model, {
      kind: "path",
      fromId: asFqn("a"),
      toId: asFqn("b"),
    });
    expect(trace.pathFound).toBe(true);
    expect(trace.nodeRoles.has(asFqn("y.relay"))).toBe(true);
    // False transitive branch through X must NOT be included!
    expect(trace.nodeRoles.has(asFqn("x.c1"))).toBe(false);
    expect(trace.nodeRoles.has(asFqn("x.c2"))).toBe(false);

    const pathExpanded = computePathUnfurlExpansion(
      model,
      new Set(),
      asFqn("a"),
      asFqn("b"),
    );
    expect(pathExpanded.has(asFqn("y"))).toBe(true);
    expect(pathExpanded.has(asFqn("x"))).toBe(false);

    // Multi-hop upstream blast radius from B reaches y.relay (1 hop), x.c2 (1 hop), and a (2 hops)
    const blast = projectFrontier(model, {
      expandedIds: new Set([asFqn("y")]),
      rootScope: null,
      spotlightId: null,
      trace: {
        kind: "blast-radius",
        nodeId: asFqn("b"),
        direction: "upstream",
        maxHops: 2,
      },
      direction: "RIGHT",
    });
    expect(blast.nodes[asFqn("b")]?.traceRole).toBe("origin");
    expect(blast.nodes[asFqn("y.relay")]?.traceRole).toBe("upstream");
    expect(blast.nodes[asFqn("y.relay")]?.hopDistance).toBe(1);
    expect(blast.nodes[asFqn("a")]?.traceRole).toBe("upstream");
    expect(blast.nodes[asFqn("a")]?.hopDistance).toBe(2);
  });

  test("computeArchDiff synthesizes removed ghost nodes/edges, detects field edits, and rolls up diffCounts onto collapsed parents", () => {
    const base = buildFixtureModel();
    const headElements = { ...base.elements };
    // Modify mall.order.db technology & title
    headElements[asFqn("mall.order.db")] = {
      ...base.elements[asFqn("mall.order.db")]!,
      title: "Orders Aurora DB",
      technology: "Aurora PostgreSQL",
    };
    // Remove pay.webhook
    delete headElements[asFqn("pay.webhook")];
    headElements[asFqn("pay")] = {
      ...base.elements[asFqn("pay")]!,
      childIds: [asFqn("pay.api")],
    };
    // Add pay.ledger
    headElements[asFqn("pay.ledger")] = {
      id: asFqn("pay.ledger"),
      parentId: asFqn("pay"),
      childIds: [],
      kind: "database",
      title: "Settlement Ledger",
      technology: "PostgreSQL",
      description: null,
      tags: [],
      links: [],
      style: { shape: "cylinder", color: "amber", border: "solid" },
    };
    headElements[asFqn("pay")] = {
      ...headElements[asFqn("pay")]!,
      childIds: [asFqn("pay.api"), asFqn("pay.ledger")],
    };

    const head: ArchModel = {
      ...base,
      elements: headElements,
      relations: [
        ...base.relations.filter((r) => r.id !== "r6"),
        {
          id: "r_new",
          source: asFqn("pay.api"),
          target: asFqn("pay.ledger"),
          title: "Append entry",
          technology: "SQL",
          kind: null,
          line: "solid",
        },
      ],
    };

    const { mergedModel, diff } = computeArchDiff(base, head);
    expect(diff.nodeStatus[asFqn("pay.ledger")]).toBe("added");
    expect(diff.nodeStatus[asFqn("pay.webhook")]).toBe("removed");
    expect(diff.nodeStatus[asFqn("mall.order.db")]).toBe("modified");
    expect(diff.nodeFieldChanges[asFqn("mall.order.db")]?.length).toBe(2);
    // Ghost removed element is synthesized back into mergedModel
    expect(mergedModel.elements[asFqn("pay.webhook")]).toBeDefined();
    expect(mergedModel.elements[asFqn("pay")]?.childIds).toContain(asFqn("pay.webhook"));

    // Collapsed top-level 'mall' & 'pay' roll up hidden descendant changes!
    const collapsed = projectFrontier(
      mergedModel,
      {
        expandedIds: new Set(),
        rootScope: null,
        spotlightId: null,
        diffOnlyChanges: true,
        direction: "RIGHT",
      },
      diff,
    );
    expect(collapsed.nodes[asFqn("mall")]?.diffCounts?.modified).toBe(1);
    expect(collapsed.nodes[asFqn("pay")]?.diffCounts?.added).toBeGreaterThanOrEqual(1);
    expect(collapsed.nodes[asFqn("pay")]?.diffCounts?.removed).toBeGreaterThanOrEqual(1);
    // Unchanged 'user' is dimmed under diffOnlyChanges
    expect(collapsed.nodes[asFqn("user")]?.isSpotlighted).toBe(false);
    expect(collapsed.nodes[asFqn("pay")]?.isSpotlighted).toBe(true);
  });
});
