#!/usr/bin/env bun
import { join, resolve } from "node:path";
import { asFqn, type ArchModel } from "../packages/contracts/src/index.ts";
import { loadArchModelFromWorkspace } from "../packages/c4-loader/src/index.ts";
import { extractFromTsWorkspace } from "../packages/extractors/src/index.ts";
import {
  buildStaticSiteDir,
  type StaticWorkspaceSpec,
} from "../apps/cli/src/static-builder.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const OUT_DIR = join(REPO_ROOT, "dist-demo");

function buildEvolvedEcommerceHead(base: ArchModel): ArchModel {
  const fraudId = asFqn("mall.orders.fraud_check");
  const ordersEl = base.elements[asFqn("mall.orders")];
  const sagaEl = base.elements[asFqn("mall.orders.saga")];
  const cacheEl = base.elements[asFqn("mall.inventory.cache")];
  const removedNotifyId = asFqn("notify");

  const nextElements = { ...base.elements };
  if (ordersEl) {
    nextElements[asFqn("mall.orders")] = {
      ...ordersEl,
      childIds: [...ordersEl.childIds, fraudId],
    };
  }
  nextElements[fraudId] = {
    id: fraudId,
    parentId: asFqn("mall.orders"),
    childIds: [],
    kind: "service",
    title: "Fraud Risk Engine",
    technology: "Rust / ONNX",
    description: "Real-time checkout risk scoring introduced in v2.",
    tags: ["critical"],
    links: [],
    style: { shape: "rectangle", color: "green", border: "solid" },
  };
  if (sagaEl) {
    nextElements[asFqn("mall.orders.saga")] = {
      ...sagaEl,
      technology: "Go + Temporal Workflows",
      description:
        "Migrated checkout saga onto durable Temporal workflow execution.",
    };
  }
  if (cacheEl) {
    nextElements[asFqn("mall.inventory.cache")] = {
      ...cacheEl,
      technology: "Valkey 8 Cluster",
    };
  }

  const nextRelations = [
    ...base.relations.filter(
      (r) => r.source !== removedNotifyId && r.target !== removedNotifyId,
    ),
    {
      id: "rel-v2-fraud-score",
      source: asFqn("mall.orders.saga"),
      target: fraudId,
      title: "Score checkout risk",
      technology: "gRPC",
      kind: null,
      line: "solid" as const,
    },
  ];

  const rootIds = base.rootIds.filter((id) => id !== removedNotifyId);
  if (nextElements[removedNotifyId]) {
    delete nextElements[removedNotifyId];
  }

  return {
    ...base,
    rootIds,
    elements: nextElements,
    relations: nextRelations,
  };
}

async function main(): Promise<void> {
  const ecommerce = await loadArchModelFromWorkspace(
    join(REPO_ROOT, "examples/ecommerce-platform"),
  );
  const cjkGateway = await loadArchModelFromWorkspace(
    join(REPO_ROOT, "tests/fixtures/cjk-gateway"),
  );
  const modularCloud = await loadArchModelFromWorkspace(
    join(REPO_ROOT, "tests/fixtures/modular-cloud-platform"),
  );
  const unfurlSelf = extractFromTsWorkspace(REPO_ROOT);

  const workspaces: StaticWorkspaceSpec[] = [
    {
      id: "ecommerce-platform",
      title: "E-Commerce Platform (4-Level)",
      subtitle: "Press Enter to unfurl, A for Blast Radius, P for Path Unfurl",
      model: ecommerce,
    },
    {
      id: "cjk-gateway",
      title: "云原生 API 网关 (5-Level CJK)",
      subtitle: "5-level Chinese architecture corpus with 14+ views",
      model: cjkGateway,
    },
    {
      id: "modular-cloud",
      title: "Modular Cloud Platform",
      subtitle: "Multi-file .c4 workspace with cross-file extensions",
      model: modularCloud,
    },
    {
      id: "ecommerce-diff",
      title: "Visual Diff Demo (v1 → v2)",
      subtitle: "Added Fraud Risk Engine, Temporal Saga migration & removed Notify",
      baseModel: ecommerce,
      model: buildEvolvedEcommerceHead(ecommerce),
    },
    {
      id: "unfurl-self",
      title: "Unfurl Self-Architecture (TS Extractor)",
      subtitle: "Zero-handwriting architecture auto-extracted from Unfurl's TypeScript monorepo",
      model: unfurlSelf,
    },
  ];

  buildStaticSiteDir(OUT_DIR, workspaces, {
    defaultWorkspaceId: "ecommerce-platform",
    title: "Unfurl — Live Interactive Architecture Canvas",
  });

  console.log(
    JSON.stringify({
      ok: true,
      outDir: OUT_DIR,
      workspaces: workspaces.map((w) => ({
        id: w.id,
        elements: Object.keys(w.model.elements).length,
        hasDiff: Boolean(w.baseModel),
      })),
    }),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
