import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel, type Point, type Rect } from "@unfurl/contracts";
import { projectFrontier } from "../../projection/src/index.ts";
import {
  CompoundIncrementalLayouter,
  computeFocalCameraCompensation,
} from "../src/index.ts";

function distPointToRectBorder(p: Point, r: Rect): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
  if (dx > 0 || dy > 0) {
    return Math.hypot(dx, dy);
  }
  // Inside rect: distance to nearest edge
  return Math.min(
    Math.abs(p.x - r.x),
    Math.abs(r.x + r.width - p.x),
    Math.abs(p.y - r.y),
    Math.abs(r.y + r.height - p.y),
  );
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    a.x + a.width > b.x + 1 &&
    a.y < b.y + b.height - 1 &&
    a.y + a.height > b.y + 1
  );
}

function buildMultiLevelFixture(): ArchModel {
  const s = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  return {
    version: 1,
    rootIds: [asFqn("customer"), asFqn("mall"), asFqn("payment"), asFqn("notify")],
    elements: {
      [asFqn("customer")]: {
        id: asFqn("customer"),
        parentId: null,
        childIds: [],
        kind: "person",
        title: "Customer",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: { ...s, shape: "person" },
      },
      [asFqn("mall")]: {
        id: asFqn("mall"),
        parentId: null,
        childIds: [asFqn("mall.edge"), asFqn("mall.orders")],
        kind: "system",
        title: "Commerce Cloud",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("mall.edge")]: {
        id: asFqn("mall.edge"),
        parentId: asFqn("mall"),
        childIds: [],
        kind: "service",
        title: "API Gateway",
        technology: "Envoy",
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("mall.orders")]: {
        id: asFqn("mall.orders"),
        parentId: asFqn("mall"),
        childIds: [asFqn("mall.orders.api"), asFqn("mall.orders.db")],
        kind: "subsystem",
        title: "Order Domain",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("mall.orders.api")]: {
        id: asFqn("mall.orders.api"),
        parentId: asFqn("mall.orders"),
        childIds: [],
        kind: "component",
        title: "Order API",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("mall.orders.db")]: {
        id: asFqn("mall.orders.db"),
        parentId: asFqn("mall.orders"),
        childIds: [],
        kind: "database",
        title: "Orders DB",
        technology: "PostgreSQL",
        description: null,
        tags: [],
        links: [],
        style: { ...s, shape: "cylinder" },
      },
      [asFqn("payment")]: {
        id: asFqn("payment"),
        parentId: null,
        childIds: [asFqn("payment.api")],
        kind: "system",
        title: "Payment Clearing",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("payment.api")]: {
        id: asFqn("payment.api"),
        parentId: asFqn("payment"),
        childIds: [],
        kind: "service",
        title: "Checkout API",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: s,
      },
      [asFqn("notify")]: {
        id: asFqn("notify"),
        parentId: null,
        childIds: [],
        kind: "external",
        title: "Notification Hub",
        technology: "SES",
        description: null,
        tags: [],
        links: [],
        style: s,
      },
    },
    relations: [
      {
        id: "r1",
        source: asFqn("customer"),
        target: asFqn("mall.edge"),
        title: "HTTPS",
        technology: "TLS",
        kind: null,
        line: "solid",
      },
      {
        id: "r2",
        source: asFqn("mall.edge"),
        target: asFqn("mall.orders.api"),
        title: "gRPC",
        technology: "gRPC",
        kind: null,
        line: "solid",
      },
      {
        id: "r3",
        source: asFqn("mall.orders.api"),
        target: asFqn("mall.orders.db"),
        title: "SQL",
        technology: "SQL",
        kind: null,
        line: "solid",
      },
      {
        id: "r4",
        source: asFqn("mall.orders.api"),
        target: asFqn("payment.api"),
        title: "Charge",
        technology: "HTTPS",
        kind: null,
        line: "solid",
      },
      {
        id: "r5",
        source: asFqn("mall.orders.api"),
        target: asFqn("notify"),
        title: "Notify",
        technology: "Webhook",
        kind: "async",
        line: "dashed",
      },
    ],
    presets: [],
  };
}

describe("@unfurl/layout", () => {
  test("produces non-overlapping compound layout with exact cross-hierarchy and internal edge world endpoints", async () => {
    const model = buildMultiLevelFixture();
    const layouter = new CompoundIncrementalLayouter();

    const f0 = projectFrontier(model, {
      expandedIds: new Set(),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const scene0 = await layouter.layout(f0, null);

    const f1 = projectFrontier(model, {
      expandedIds: new Set([asFqn("mall"), asFqn("mall.orders")]),
      rootScope: null,
      spotlightId: null,
      direction: "RIGHT",
    });
    const scene1 = await layouter.layout(f1, scene0);

    // 1. Siblings at root never overlap
    const rootRects = f1.rootIds.map((id) => scene1.nodes[id]!.worldRect);
    for (let i = 0; i < rootRects.length; i++) {
      for (let j = i + 1; j < rootRects.length; j++) {
        expect(rectsOverlap(rootRects[i]!, rootRects[j]!)).toBe(false);
      }
    }

    // 2. Parent containers strictly enclose their children
    const mallRect = scene1.nodes[asFqn("mall")]!.worldRect;
    const ordersRect = scene1.nodes[asFqn("mall.orders")]!.worldRect;
    const apiRect = scene1.nodes[asFqn("mall.orders.api")]!.worldRect;
    const dbRect = scene1.nodes[asFqn("mall.orders.db")]!.worldRect;

    expect(ordersRect.x).toBeGreaterThanOrEqual(mallRect.x);
    expect(ordersRect.y).toBeGreaterThanOrEqual(mallRect.y);
    expect(ordersRect.x + ordersRect.width).toBeLessThanOrEqual(
      mallRect.x + mallRect.width + 0.5,
    );
    expect(apiRect.x).toBeGreaterThanOrEqual(ordersRect.x);
    expect(dbRect.x + dbRect.width).toBeLessThanOrEqual(
      ordersRect.x + ordersRect.width + 0.5,
    );

    // 3. Cross-hierarchy edge (mall.orders.api -> payment) and internal edge (mall.orders.api -> mall.orders.db)
    // must start & end directly on source/target borders in world space
    const crossEdge = scene1.edges.find(
      (e) =>
        e.source === asFqn("mall.orders.api") && e.target === asFqn("payment"),
    );
    expect(crossEdge).toBeDefined();
    expect(crossEdge!.points.length).toBeGreaterThanOrEqual(2);
    const payRect = scene1.nodes[asFqn("payment")]!.worldRect;
    expect(distPointToRectBorder(crossEdge!.points[0]!, apiRect)).toBeLessThanOrEqual(4);
    expect(
      distPointToRectBorder(crossEdge!.points[crossEdge!.points.length - 1]!, payRect),
    ).toBeLessThanOrEqual(4);

    const internalEdge = scene1.edges.find(
      (e) =>
        e.source === asFqn("mall.orders.api") &&
        e.target === asFqn("mall.orders.db"),
    );
    expect(internalEdge).toBeDefined();
    expect(
      distPointToRectBorder(internalEdge!.points[0]!, apiRect),
    ).toBeLessThanOrEqual(4);
    expect(
      distPointToRectBorder(
        internalEdge!.points[internalEdge!.points.length - 1]!,
        dbRect,
      ),
    ).toBeLessThanOrEqual(4);

    // 4. Mental-map preservation: customer stays strictly left of payment
    const cust0 = scene0.nodes[asFqn("customer")]!.worldRect;
    const pay0 = scene0.nodes[asFqn("payment")]!.worldRect;
    const cust1 = scene1.nodes[asFqn("customer")]!.worldRect;
    expect(cust0.x).toBeLessThan(pay0.x);
    expect(cust1.x).toBeLessThan(payRect.x);
  });

  test("computeFocalCameraCompensation keeps focal node screen-space anchor invariant", async () => {
    const model = buildMultiLevelFixture();
    const layouter = new CompoundIncrementalLayouter();

    const s0 = await layouter.layout(
      projectFrontier(model, {
        expandedIds: new Set(),
        rootScope: null,
        spotlightId: null,
        direction: "RIGHT",
      }),
      null,
    );
    const s1 = await layouter.layout(
      projectFrontier(model, {
        expandedIds: new Set([asFqn("mall")]),
        rootScope: null,
        spotlightId: null,
        direction: "RIGHT",
      }),
      s0,
    );

    const initialCamera = { panX: 120, panY: 80, zoom: 0.9 };
    const { exactPinnedCamera } = computeFocalCameraCompensation(
      s0,
      s1,
      initialCamera,
      { width: 1440, height: 900 },
      { focalNodeId: asFqn("mall"), anchorKind: "center" },
    );

    const r0 = s0.nodes[asFqn("mall")]!.worldRect;
    const r1 = s1.nodes[asFqn("mall")]!.worldRect;
    const prevScreenX = (r0.x + r0.width / 2) * initialCamera.zoom + initialCamera.panX;
    const prevScreenY = (r0.y + r0.height / 2) * initialCamera.zoom + initialCamera.panY;
    const nextScreenX =
      (r1.x + r1.width / 2) * exactPinnedCamera.zoom + exactPinnedCamera.panX;
    const nextScreenY =
      (r1.y + r1.height / 2) * exactPinnedCamera.zoom + exactPinnedCamera.panY;

    expect(Math.abs(nextScreenX - prevScreenX)).toBeLessThan(0.001);
    expect(Math.abs(nextScreenY - prevScreenY)).toBeLessThan(0.001);
  });
});
