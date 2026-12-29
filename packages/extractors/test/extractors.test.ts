import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asFqn } from "@unfurl/contracts";
import {
  detectSourceKind,
  extractFromInfraManifests,
  extractFromTsWorkspace,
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
});
