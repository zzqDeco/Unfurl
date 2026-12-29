import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel } from "@unfurl/contracts";
import { UnfurlSession } from "../src/index.ts";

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
});
