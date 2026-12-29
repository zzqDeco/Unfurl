import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel, type UnfurlState } from "@unfurl/contracts";
import {
  computeEdgeUnfurlExpansion,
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
});
