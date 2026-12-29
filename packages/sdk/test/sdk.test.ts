import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel } from "@unfurl/contracts";
import {
  parseHashToUnfurlState,
  serializeUnfurlStateToHash,
  UnfurlSession,
} from "../src/index.ts";

function makeSdkModel(): ArchModel {
  const baseStyle = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  return {
    version: 1,
    rootIds: [asFqn("web"), asFqn("core"), asFqn("pay")],
    elements: {
      [asFqn("web")]: {
        id: asFqn("web"),
        parentId: null,
        childIds: [],
        kind: "webapp",
        title: "Web App",
        technology: "React",
        description: null,
        tags: [],
        links: [],
        style: { ...baseStyle, shape: "browser" },
      },
      [asFqn("core")]: {
        id: asFqn("core"),
        parentId: null,
        childIds: [asFqn("core.api"), asFqn("core.db")],
        kind: "system",
        title: "Core Platform",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("core.api")]: {
        id: asFqn("core.api"),
        parentId: asFqn("core"),
        childIds: [],
        kind: "service",
        title: "Core API",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("core.db")]: {
        id: asFqn("core.db"),
        parentId: asFqn("core"),
        childIds: [],
        kind: "database",
        title: "Core DB",
        technology: "PostgreSQL",
        description: null,
        tags: [],
        links: [],
        style: { ...baseStyle, shape: "cylinder" },
      },
      [asFqn("pay")]: {
        id: asFqn("pay"),
        parentId: null,
        childIds: [asFqn("pay.gateway")],
        kind: "system",
        title: "Payments",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
      [asFqn("pay.gateway")]: {
        id: asFqn("pay.gateway"),
        parentId: asFqn("pay"),
        childIds: [],
        kind: "service",
        title: "Payment Gateway",
        technology: "Rust",
        description: null,
        tags: [],
        links: [],
        style: baseStyle,
      },
    },
    relations: [
      {
        id: "r1",
        source: asFqn("web"),
        target: asFqn("core.api"),
        title: "HTTPS",
        technology: "TLS",
        kind: null,
        line: "solid",
      },
      {
        id: "r2",
        source: asFqn("core.api"),
        target: asFqn("core.db"),
        title: "SQL",
        technology: "PostgreSQL",
        kind: null,
        line: "solid",
      },
      {
        id: "r3",
        source: asFqn("core.api"),
        target: asFqn("pay.gateway"),
        title: "Charge",
        technology: "gRPC",
        kind: null,
        line: "solid",
      },
    ],
    presets: [
      {
        id: "deep",
        title: "Core Expanded",
        expandedIds: [asFqn("core")],
        rootScope: null,
      },
    ],
  };
}

describe("@unfurl/sdk UnfurlSession", () => {
  test("supports headless embed lifecycle: loadModel, unfurl/refurl, edge-unfurl, undo/redo, spatial nav, and destroy", async () => {
    const changes: number[] = [];
    const session = new UnfurlSession({
      theme: "light",
      keyboardScope: "element",
      syncUrlHash: false,
      onChange: (snap) => {
        changes.push(snap.frontier?.orderedNodeIds.length ?? 0);
      },
    });

    await session.loadModel(makeSdkModel());
    const snap0 = session.getSnapshot();
    expect(snap0.theme).toBe("light");
    expect(snap0.loading).toBe(false);
    expect(snap0.scene).not.toBeNull();
    expect(snap0.frontier?.orderedNodeIds).toEqual([
      asFqn("web"),
      asFqn("core"),
      asFqn("pay"),
    ]);

    // Programmatic unfurl with plain string ID
    await session.unfurl("core", { preserveSelection: true });
    const snap1 = session.getSnapshot();
    expect(snap1.frontier?.nodes[asFqn("core")]?.mode).toBe("container");
    expect(snap1.frontier?.orderedNodeIds).toContain(asFqn("core.api"));
    expect(snap1.selectedNodeId).toBe(asFqn("core"));
    expect(snap1.canUndo).toBe(true);

    // Programmatic refurl & undo/redo
    await session.refurl("core");
    expect(session.getSnapshot().frontier?.nodes[asFqn("core")]?.mode).toBe(
      "collapsed",
    );
    await session.undo();
    expect(session.getSnapshot().frontier?.nodes[asFqn("core")]?.mode).toBe(
      "container",
    );
    await session.redo();
    expect(session.getSnapshot().frontier?.nodes[asFqn("core")]?.mode).toBe(
      "collapsed",
    );

    // Edge-Unfurl expands both 'core' and 'pay' down to leaf endpoints
    await session.unfurlEdgeEndpoints("edge:core->pay");
    const snapEdge = session.getSnapshot();
    expect(snapEdge.frontier?.orderedNodeIds).toContain(asFqn("core.api"));
    expect(snapEdge.frontier?.orderedNodeIds).toContain(asFqn("pay.gateway"));

    // Spatial nav & destroy cleanup
    session.selectNode("web");
    session.moveFocusSpatial("RIGHT");
    expect(session.getSnapshot().selectedNodeId).not.toBe(asFqn("web"));
    expect(changes.length).toBeGreaterThan(2);

    session.destroy();
  });

  test("supports Blast Radius cycling, Path Unfurl, Visual Diff navigation, SVG export, and #trace URL sync", async () => {
    const model = makeSdkModel();
    const session = new UnfurlSession({ syncUrlHash: false, keyboardScope: "none" });
    await session.loadModel(model);

    // 1. Blast Radius cycles downstream -> upstream -> both -> off
    await session.cycleBlastRadius("web");
    expect(session.getSnapshot().state.trace).toEqual({
      kind: "blast-radius",
      nodeId: asFqn("web"),
      direction: "downstream",
      maxHops: 2,
    });
    await session.setBlastMaxHops(3);
    expect(session.getSnapshot().state.trace).toEqual({
      kind: "blast-radius",
      nodeId: asFqn("web"),
      direction: "downstream",
      maxHops: 3,
    });
    await session.cycleBlastRadius("web");
    expect(session.getSnapshot().state.trace?.kind).toBe("blast-radius");
    await session.cycleBlastRadius("web");
    await session.cycleBlastRadius("web");
    expect(session.getSnapshot().state.trace).toBeNull();

    // 2. Path Unfurl from web -> pay.gateway expands core and pay automatically
    const pathRes = await session.applyPathTrace("web", "pay.gateway");
    expect(pathRes.reachable).toBe(true);
    expect(session.getSnapshot().state.expandedIds.has(asFqn("core"))).toBe(true);
    expect(session.getSnapshot().state.expandedIds.has(asFqn("pay"))).toBe(true);

    // 3. Headless SVG export works from session
    const svg = session.exportSvg({ title: "SDK Export" });
    expect(svg).not.toBeNull();
    expect(svg!.startsWith("<svg ")).toBe(true);
    expect(svg!).toContain("Payment Gateway");

    // 4. Visual Diff mode & jumpToChangedNode
    const headModel: ArchModel = {
      ...model,
      elements: {
        ...model.elements,
        [asFqn("core.api")]: {
          ...model.elements[asFqn("core.api")]!,
          technology: "Rust",
        },
      },
    };
    const overlay = await session.loadDiffModels(model, headModel);
    expect(overlay.summary.modified).toBe(1);
    const jumped = await session.jumpToChangedNode();
    expect(jumped).toBe(asFqn("core.api"));
    await session.setDiffOnlyChanges(true);
    expect(session.getSnapshot().state.diffOnlyChanges).toBe(true);
    await session.clearDiff();
    expect(session.getSnapshot().diffOverlay).toBeNull();

    // 5. #trace= & #diffonly=1 URL round-trip
    const hash = serializeUnfurlStateToHash({
      expandedIds: new Set([asFqn("core")]),
      rootScope: null,
      spotlightId: null,
      trace: { kind: "path", fromId: asFqn("web"), toId: asFqn("pay.gateway") },
      diffOnlyChanges: true,
      direction: "RIGHT",
    });
    expect(hash).toContain("trace=");
    expect(hash).toContain("diffonly=1");
    const parsed = parseHashToUnfurlState(hash);
    expect(parsed.trace).toEqual({
      kind: "path",
      fromId: asFqn("web"),
      toId: asFqn("pay.gateway"),
    });
    expect(parsed.diffOnlyChanges).toBe(true);

    session.destroy();
  });
});
