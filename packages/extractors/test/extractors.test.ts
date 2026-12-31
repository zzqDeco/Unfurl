import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asFqn } from "@unfurl/contracts";
import {
  detectSourceKind,
  extractFromGoWorkspace,
  extractFromInfraManifests,
  extractFromPythonWorkspace,
  extractFromRustWorkspace,
  extractFromTsWorkspace,
  scanGoImports,
  scanPythonImports,
  scanRustImports,
  scanTsImportSpecifiers,
} from "../src/index.ts";

const REPO_ROOT = join(import.meta.dir, "../../..");

describe("@unfurl/extractors zero-handwriting extractors", () => {
  test("extractFromTsWorkspace self-extracts the Unfurl monorepo with accurate packages, module edges, and sourceLocations", () => {
    const model = extractFromTsWorkspace(REPO_ROOT);

    expect(model.rootIds).toContain(asFqn("packages"));
    expect(model.rootIds).toContain(asFqn("apps"));
    expect(model.elements[asFqn("packages.contracts")]).toBeDefined();
    expect(model.elements[asFqn("packages.projection")]).toBeDefined();
    expect(model.elements[asFqn("packages.renderer")]).toBeDefined();
    expect(model.elements[asFqn("apps.web")]).toBeDefined();
    expect(model.elements[asFqn("apps.cli")]).toBeDefined();

    // Every extracted package & relation carries sourceLocation metadata
    expect(model.elements[asFqn("packages.projection")]?.sourceLocation?.file).toContain(
      "packages/projection",
    );
    expect(model.relations.length).toBeGreaterThan(15);
    const hasProjectionToContracts = model.relations.some(
      (r) =>
        r.source.startsWith("packages.projection") &&
        r.target.startsWith("packages.contracts") &&
        Boolean(r.sourceLocation?.line && r.sourceLocation.line >= 1),
    );
    expect(hasProjectionToContracts).toBe(true);
    expect(detectSourceKind(REPO_ROOT)).toBe("ts");
  });

  test("scanTsImportSpecifiers ignores commented-out imports and records exact 1-based lines", () => {
    const sample = `
// import { fake } from "./ignored";
/*
  import { alsoFake } from "./ignored-block";
*/
import { a } from "@unfurl/contracts";
export { b } from "./real-mod.ts";
const dyn = () => import("./lazy.ts");
`;
    const found = scanTsImportSpecifiers(sample);
    expect(found).toEqual([
      { specifier: "@unfurl/contracts", line: 6 },
      { specifier: "./real-mod.ts", line: 7 },
      { specifier: "./lazy.ts", line: 8 },
    ]);
  });

  test("extractFromInfraManifests parses Docker Compose & multi-doc Kubernetes YAML with semantic shapes and relations", () => {
    const tmp = mkdtempSync(join(tmpdir(), "unfurl-infra-test-"));
    try {
      const composeFile = join(tmp, "compose.yaml");
      writeFileSync(
        composeFile,
        `name: shop_stack
services:
  gateway:
    image: nginx:1.27
    ports:
      - "8080:80"
    depends_on:
      - api
  api:
    image: ghcr.io/demo/api:v1
    depends_on:
      postgres:
        condition: service_healthy
      events:
        condition: service_started
  postgres:
    image: postgres:16
  events:
    image: redpanda:latest
`,
        "utf8",
      );

      const k8sFile = join(tmp, "k8s.yaml");
      writeFileSync(
        k8sFile,
        `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-ingress
  namespace: prod
spec:
  rules:
    - http:
        paths:
          - path: /api
            backend:
              service:
                name: orders-svc
---
apiVersion: v1
kind: Service
metadata:
  name: orders-svc
  namespace: prod
spec:
  selector:
    app: orders
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders-api
  namespace: prod
spec:
  template:
    metadata:
      labels:
        app: orders
    spec:
      containers:
        - name: api
          image: ghcr.io/demo/orders:2.0
          envFrom:
            - configMapRef:
                name: orders-cfg
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: orders-cfg
  namespace: prod
data:
  LOG_LEVEL: info
`,
        "utf8",
      );

      expect(detectSourceKind(composeFile)).toBe("infra");
      expect(detectSourceKind(tmp)).toBe("infra");

      const model = extractFromInfraManifests(tmp);

      // Docker Compose checks
      expect(model.elements[asFqn("compose_shop_stack.gateway")]?.style.shape).toBe(
        "browser",
      );
      expect(model.elements[asFqn("compose_shop_stack.postgres")]?.style.shape).toBe(
        "cylinder",
      );
      expect(model.elements[asFqn("compose_shop_stack.events")]?.style.shape).toBe(
        "queue",
      );
      expect(
        model.relations.some(
          (r) =>
            r.source === asFqn("compose_shop_stack.api") &&
            r.target === asFqn("compose_shop_stack.postgres"),
        ),
      ).toBe(true);

      // Kubernetes Ingress -> Service -> Deployment -> ConfigMap wiring
      const ing = asFqn("k8s_prod.ingress_web_ingress");
      const svc = asFqn("k8s_prod.service_orders_svc");
      const dep = asFqn("k8s_prod.deployment_orders_api");
      const cfg = asFqn("k8s_prod.configmap_orders_cfg");
      expect(model.elements[dep]?.sourceLocation?.file).toBe(k8sFile);
      expect(model.elements[dep]?.sourceLocation?.line).toBeGreaterThan(20);
      expect(model.relations.some((r) => r.source === ing && r.target === svc)).toBe(
        true,
      );
      expect(model.relations.some((r) => r.source === svc && r.target === dep)).toBe(
        true,
      );
      expect(model.relations.some((r) => r.source === dep && r.target === cfg)).toBe(
        true,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanGoImports & extractFromGoWorkspace extract Go modules, nested packages, semantic shapes, and sourceLocations", () => {
    const sample = `package main
// import "ignored/line"
/*
import "ignored/block"
*/
const raw = \`import "ignored/raw"\`
import "fmt"
import (
\t"context"
\tord "github.com/acme/shop/internal/orders"
\t"github.com/acme/shop/internal/db"
)
`;
    const scanned = scanGoImports(sample);
    expect(scanned).toEqual([
      { importPath: "fmt", line: 7 },
      { importPath: "context", line: 9 },
      { importPath: "github.com/acme/shop/internal/orders", line: 10 },
      { importPath: "github.com/acme/shop/internal/db", line: 11 },
    ]);

    const tmp = mkdtempSync(join(tmpdir(), "unfurl-go-test-"));
    try {
      mkdirSync(join(tmp, "cmd", "api"), { recursive: true });
      mkdirSync(join(tmp, "internal", "orders"), { recursive: true });
      mkdirSync(join(tmp, "internal", "store"), { recursive: true });

      writeFileSync(
        join(tmp, "go.mod"),
        "module github.com/acme/shop\n\ngo 1.23\n",
        "utf8",
      );
      writeFileSync(
        join(tmp, "cmd", "api", "main.go"),
        `package main
import (
\t"github.com/acme/shop/internal/orders"
)
func main() { _ = orders.Place() }
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "internal", "orders", "service.go"),
        `package orders
import "github.com/acme/shop/internal/store"
func Place() error { return store.Save() }
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "internal", "store", "pg.go"),
        `package store
func Save() error { return nil }
`,
        "utf8",
      );

      expect(detectSourceKind(tmp)).toBe("go");
      expect(detectSourceKind(join(tmp, "go.mod"))).toBe("go");

      const model = extractFromGoWorkspace(tmp);
      expect(model.rootIds).toContain(asFqn("cmd"));
      expect(model.rootIds).toContain(asFqn("internal"));
      const apiId = asFqn("cmd.api");
      const ordersId = asFqn("internal.orders");
      const storeId = asFqn("internal.store");
      expect(model.elements[apiId]).toBeDefined();
      expect(model.elements[ordersId]).toBeDefined();
      expect(model.elements[storeId]?.style.shape).toBe("cylinder");
      expect(model.elements[ordersId]?.sourceLocation?.file).toContain(
        "service.go",
      );

      const relApiToOrders = model.relations.find(
        (r) => r.source === apiId && r.target === ordersId,
      );
      expect(relApiToOrders).toBeDefined();
      expect(relApiToOrders?.sourceLocation?.line).toBe(3);

      const relOrdersToStore = model.relations.find(
        (r) => r.source === ordersId && r.target === storeId,
      );
      expect(relOrdersToStore).toBeDefined();
      expect(relOrdersToStore?.sourceLocation?.line).toBe(2);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanRustImports & extractFromRustWorkspace extract Cargo workspaces, crates, modules, and cross-crate edges", () => {
    const sample = `
// use fake_crate::Nope;
/* outer /* nested use still_fake::Item; */ end */
use shop_core::domain::{Order, Receipt};
mod handlers;
extern crate serde;
`;
    const scanned = scanRustImports(sample);
    expect(scanned).toEqual([
      { path: "shop_core::domain::Order", kind: "use", line: 4 },
      { path: "shop_core::domain::Receipt", kind: "use", line: 4 },
      { path: "handlers", kind: "mod", line: 5 },
      { path: "serde", kind: "extern", line: 6 },
    ]);

    const tmp = mkdtempSync(join(tmpdir(), "unfurl-rust-test-"));
    try {
      mkdirSync(join(tmp, "crates", "gateway", "src"), { recursive: true });
      mkdirSync(join(tmp, "crates", "shop-core", "src"), { recursive: true });

      writeFileSync(
        join(tmp, "Cargo.toml"),
        `[workspace]
members = ["crates/gateway", "crates/shop-core"]
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "gateway", "Cargo.toml"),
        `[package]
name = "gateway"
version = "0.1.0"

[dependencies]
shop-core = { path = "../shop-core" }
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "gateway", "src", "main.rs"),
        `mod routes;
use shop_core::ledger;

fn main() {
    let _ = routes::run();
    let _ = ledger::post();
}
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "gateway", "src", "routes.rs"),
        `pub fn run() {}
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "shop-core", "Cargo.toml"),
        `[package]
name = "shop-core"
version = "0.1.0"
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "shop-core", "src", "lib.rs"),
        `pub mod ledger;
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "crates", "shop-core", "src", "ledger.rs"),
        `pub fn post() {}
`,
        "utf8",
      );

      expect(detectSourceKind(tmp)).toBe("rust");
      expect(detectSourceKind(join(tmp, "Cargo.toml"))).toBe("rust");

      const model = extractFromRustWorkspace(tmp);
      expect(model.rootIds).toContain(asFqn("gateway"));
      expect(model.rootIds).toContain(asFqn("shop_core"));
      expect(model.elements[asFqn("gateway.routes")]).toBeDefined();
      expect(model.elements[asFqn("shop_core.ledger")]).toBeDefined();

      const hasCrossCrateEdge = model.relations.some(
        (r) =>
          r.source.startsWith("gateway") &&
          r.target === asFqn("shop_core.ledger") &&
          r.sourceLocation?.line === 2,
      );
      expect(hasCrossCrateEdge).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("scanPythonImports & extractFromPythonWorkspace extract src-layout packages, relative imports, and sourceLocations", () => {
    const sample = `"""
import ignored_docstring
"""
# from ignored_comment import nope
import os, shop.db as store
from .orders import (
    place_order,
    cancel_order,
)
from ..shared.events import publish
`;
    const scanned = scanPythonImports(sample);
    expect(scanned).toEqual([
      { module: "os", level: 0, importedNames: [], line: 5 },
      { module: "shop.db", level: 0, importedNames: [], line: 5 },
      {
        module: "orders",
        level: 1,
        importedNames: ["place_order", "cancel_order"],
        line: 6,
      },
      {
        module: "shared.events",
        level: 2,
        importedNames: ["publish"],
        line: 10,
      },
    ]);

    const tmp = mkdtempSync(join(tmpdir(), "unfurl-py-test-"));
    try {
      mkdirSync(join(tmp, "src", "shop", "orders"), { recursive: true });
      writeFileSync(
        join(tmp, "pyproject.toml"),
        `[project]
name = "shop"
version = "0.1.0"
`,
        "utf8",
      );
      writeFileSync(join(tmp, "src", "shop", "__init__.py"), "", "utf8");
      writeFileSync(
        join(tmp, "src", "shop", "api.py"),
        `from .orders import service
from shop import db
`,
        "utf8",
      );
      writeFileSync(join(tmp, "src", "shop", "orders", "__init__.py"), "", "utf8");
      writeFileSync(
        join(tmp, "src", "shop", "orders", "service.py"),
        `from .. import db
`,
        "utf8",
      );
      writeFileSync(
        join(tmp, "src", "shop", "db.py"),
        `def save():
    return True
`,
        "utf8",
      );

      expect(detectSourceKind(tmp)).toBe("py");
      expect(detectSourceKind(join(tmp, "pyproject.toml"))).toBe("py");

      const model = extractFromPythonWorkspace(tmp);
      expect(model.rootIds).toContain(asFqn("shop"));
      const apiId = asFqn("shop.api");
      const svcId = asFqn("shop.orders.service");
      const dbId = asFqn("shop.db");
      expect(model.elements[apiId]).toBeDefined();
      expect(model.elements[svcId]).toBeDefined();
      expect(model.elements[dbId]?.style.shape).toBe("cylinder");

      expect(
        model.relations.some(
          (r) =>
            r.source === apiId &&
            r.target === svcId &&
            r.sourceLocation?.line === 1,
        ),
      ).toBe(true);
      expect(
        model.relations.some(
          (r) =>
            r.source === svcId &&
            r.target === dbId &&
            r.sourceLocation?.line === 1,
        ),
      ).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
