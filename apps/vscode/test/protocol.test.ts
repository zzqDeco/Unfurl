import { describe, expect, test } from "bun:test";
import { asFqn, type ArchModel } from "@unfurl/contracts";
import { findBestElementForLocation } from "../src/protocol.ts";

function makeLocatedModel(): ArchModel {
  const style = {
    shape: "rectangle" as const,
    color: "primary",
    border: "solid" as const,
  };
  return {
    version: 1,
    rootIds: [asFqn("mall")],
    elements: {
      [asFqn("mall")]: {
        id: asFqn("mall"),
        parentId: null,
        childIds: [asFqn("mall.orders")],
        kind: "system",
        title: "Commerce Cloud",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style,
        sourceLocation: { file: "/repo/arch/main.c4", line: 10 },
      },
      [asFqn("mall.orders")]: {
        id: asFqn("mall.orders"),
        parentId: asFqn("mall"),
        childIds: [asFqn("mall.orders.saga")],
        kind: "subsystem",
        title: "Orders",
        technology: null,
        description: null,
        tags: [],
        links: [],
        style,
        sourceLocation: { file: "/repo/arch/main.c4", line: 24 },
      },
      [asFqn("mall.orders.saga")]: {
        id: asFqn("mall.orders.saga"),
        parentId: asFqn("mall.orders"),
        childIds: [],
        kind: "component",
        title: "Checkout Saga",
        technology: "Go",
        description: null,
        tags: [],
        links: [],
        style,
        sourceLocation: { file: "/repo/arch/main.c4", line: 35 },
      },
    },
    relations: [],
    presets: [],
  };
}

describe("apps/vscode bidirectional location resolver", () => {
  test("resolves cursor line to the deepest enclosing element declaration in the same file", () => {
    const model = makeLocatedModel();
    expect(findBestElementForLocation(model, "/repo/arch/main.c4", 12)).toBe(
      asFqn("mall"),
    );
    expect(findBestElementForLocation(model, "/repo/arch/main.c4", 28)).toBe(
      asFqn("mall.orders"),
    );
    expect(findBestElementForLocation(model, "/repo/arch/main.c4", 42)).toBe(
      asFqn("mall.orders.saga"),
    );
    expect(findBestElementForLocation(model, "/repo/arch/main.c4", 3)).toBe(
      asFqn("mall"),
    );
    expect(findBestElementForLocation(model, "/repo/other/file.c4", 10)).toBeNull();
  });
});
