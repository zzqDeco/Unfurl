import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { asFqn } from "@unfurl/contracts";
import {
  loadArchModelFromSource,
  loadArchModelFromWorkspace,
} from "../src/index.ts";

const EXAMPLES_DIR = join(
  import.meta.dir,
  "../../../examples/ecommerce-platform",
);

describe("@unfurl/c4-loader", () => {
  test("parses inline LikeC4 source and ignores unsupported deployment & dynamic views gracefully", async () => {
    const source = `
      specification {
        element actor
        element system
        element service
        element db {
          style {
            shape cylinder
            color amber
          }
        }
        deploymentNode env
        relationship async {
          line dashed
        }
        tag core
      }
      model {
        user = actor 'End User'
        app = system 'Shop App' {
          #core
          api = service 'Order API' {
            technology 'Go'
            description 'Handles checkout requests'
          }
          store = db 'Order DB' 'Primary store' 'PostgreSQL'
          api -> store 'SQL queries'
        }
        user -[async]-> app.api 'Checkout event'
      }
      deployment {
        env prod {
          instanceOf app.api
        }
      }
      views {
        view index {
          title 'Overview'
          include *
        }
        view expanded {
          title 'API Deep Dive'
          include user, app.*
        }
        dynamic view checkout_flow {
          user -> app.api 'POST /orders'
          app.api -> app.store 'INSERT'
        }
      }
    `;

    const model = await loadArchModelFromSource(source);

    expect(model.version).toBe(1);
    expect(model.rootIds).toContain(asFqn("user"));
    expect(model.rootIds).toContain(asFqn("app"));
    expect(model.elements[asFqn("app")]?.childIds).toEqual([
      asFqn("app.api"),
      asFqn("app.store"),
    ]);
    expect(model.elements[asFqn("app.store")]?.style.shape).toBe("cylinder");
    expect(model.elements[asFqn("app.api")]?.technology).toBe("Go");
    expect(model.elements[asFqn("app.api")]?.description).toBe(
      "Handles checkout requests",
    );
    expect(model.elements[asFqn("app")]?.tags).toContain("core");

    expect(model.relations.length).toBe(2);
    const asyncRel = model.relations.find(
      (r) => r.source === asFqn("user") && r.target === asFqn("app.api"),
    );
    expect(asyncRel?.line).toBe("dashed");

    // Dynamic view should be skipped; element views become presets
    expect(model.presets.some((p) => p.id === "checkout_flow")).toBe(false);
    const expandedPreset = model.presets.find((p) => p.id === "expanded");
    expect(expandedPreset).toBeDefined();
    expect(expandedPreset?.expandedIds).toContain(asFqn("app"));
  });

  test("loads multi-level ecommerce-platform workspace cleanly", async () => {
    const model = await loadArchModelFromWorkspace(EXAMPLES_DIR);

    expect(model.rootIds.length).toBeGreaterThanOrEqual(5);
    expect(model.elements[asFqn("mall")]?.childIds.length).toBe(4);
    expect(model.elements[asFqn("mall.orders")]?.childIds).toContain(
      asFqn("mall.orders.order_db"),
    );
    expect(model.elements[asFqn("mall.orders.order_db")]?.style.shape).toBe(
      "cylinder",
    );
    expect(model.elements[asFqn("mall.orders.outbox")]?.style.shape).toBe(
      "queue",
    );
    expect(model.relations.length).toBeGreaterThanOrEqual(20);
    expect(model.presets.length).toBeGreaterThanOrEqual(2);

    // Official LikeC4 AST sourceLocation metadata populated for bidirectional IDE navigation
    const sagaLoc = model.elements[asFqn("mall.orders.saga")]?.sourceLocation;
    expect(sagaLoc).toBeDefined();
    expect(sagaLoc!.file.endsWith("architecture.c4")).toBe(true);
    expect(sagaLoc!.line).toBeGreaterThan(50);
    const locatedRel = model.relations.find((r) => Boolean(r.sourceLocation));
    expect(locatedRel?.sourceLocation?.line).toBeGreaterThan(100);
  });

  test("loads a single .c4 file path directly", async () => {
    const fileModel = await loadArchModelFromWorkspace(
      join(EXAMPLES_DIR, "architecture.c4"),
    );
    expect(fileModel.rootIds.length).toBeGreaterThanOrEqual(5);
    expect(fileModel.elements[asFqn("mall.orders.order_db")]?.style.shape).toBe(
      "cylinder",
    );
  });

  test("preserves distinct storage, bucket, document shapes and border none from official LikeC4 syntax", async () => {
    const source = `
      specification {
        element blob { style { shape storage } }
        element s3 { style { shape bucket } }
        element rfc { style { shape document; border none } }
      }
      model {
        disk = blob 'Object Disk'
        assets = s3 'Media Bucket'
        spec = rfc 'Design Spec'
      }
    `;
    const model = await loadArchModelFromSource(source);
    expect(model.elements[asFqn("disk")]?.style.shape).toBe("storage");
    expect(model.elements[asFqn("assets")]?.style.shape).toBe("bucket");
    expect(model.elements[asFqn("spec")]?.style.shape).toBe("document");
    expect(model.elements[asFqn("spec")]?.style.border).toBe("none");
  });
});
