import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import {
  asFqn,
  type ArchModel,
  type AtomicRelation,
  type ElementShape,
  type ElementSpec,
  type Fqn,
  type PresetBookmark,
} from "@unfurl/contracts";
import {
  parseMiniYamlDocuments,
  yamlGet,
  yamlGetEntry,
  yamlScalar,
  yamlStringMap,
  type YamlNode,
} from "./mini-yaml.ts";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-demo",
  "dist-packages",
  "dist-release",
  "build",
]);

function slug(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return s.length > 0 ? s : "res";
}

function inferInfraShape(hint: string): {
  readonly shape: ElementShape;
  readonly color: string;
} {
  const lower = hint.toLowerCase();
  if (
    /(postgres|mysql|mariadb|redis|valkey|mongo|minio|clickhouse|elastic|opensearch|sqlite|cockroach|cassandra|etcd|db|database|storage|statefulset)/.test(
      lower,
    )
  ) {
    return { shape: "cylinder", color: "amber" };
  }
  if (/(kafka|rabbitmq|nats|pulsar|redpanda|sqs|queue|broker|mq)/.test(lower)) {
    return { shape: "queue", color: "green" };
  }
  if (/(nginx|caddy|traefik|envoy|ingress|web|frontend|ui|gateway|proxy)/.test(lower)) {
    return { shape: "browser", color: "indigo" };
  }
  return { shape: "rectangle", color: "sky" };
}

function collectYamlFiles(targetPath: string): string[] {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Infrastructure manifest path does not exist: '${abs}'`);
  }
  const st = statSync(abs);
  if (st.isFile()) return [abs];

  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      if (IGNORED_DIRS.has(entry) || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      const est = statSync(full);
      if (est.isDirectory()) {
        walk(full);
      } else {
        const ext = extname(entry).toLowerCase();
        if (ext === ".yml" || ext === ".yaml") {
          out.push(full);
        }
      }
    }
  };
  walk(abs);
  return out;
}

interface K8sRecord {
  readonly kind: string;
  readonly name: string;
  readonly namespace: string;
  readonly fqn: Fqn;
  readonly doc: YamlNode;
  readonly file: string;
  readonly line: number;
  readonly podLabels: Record<string, string>;
}

/**
 * Extracts a canonical C4 ArchModel from Docker Compose (`compose.yaml` / `docker-compose.yml`)
 * and/or Kubernetes multi-document YAML manifests with exact 1-based line `sourceLocation`s.
 */
export function extractFromInfraManifests(targetPath: string): ArchModel {
  const files = collectYamlFiles(targetPath);
  const elements: Record<Fqn, ElementSpec> = {};
  const childLists = new Map<Fqn, Fqn[]>();
  const rootIds: Fqn[] = [];
  const relations: AtomicRelation[] = [];
  const edgeDedup = new Set<string>();
  let relSeq = 0;

  const ensureChild = (parentId: Fqn | null, childId: Fqn): void => {
    if (parentId === null) {
      if (!rootIds.includes(childId)) rootIds.push(childId);
      return;
    }
    let list = childLists.get(parentId);
    if (!list) {
      list = [];
      childLists.set(parentId, list);
    }
    if (!list.includes(childId)) list.push(childId);
  };

  const addRelation = (
    source: Fqn,
    target: Fqn,
    title: string,
    technology: string | null,
    line: "solid" | "dashed",
    file: string,
    lineNum: number,
  ): void => {
    if (source === target) return;
    if (!elements[source] || !elements[target]) return;
    const key = `${source}->${target}:${title}`;
    if (edgeDedup.has(key)) return;
    edgeDedup.add(key);
    relSeq += 1;
    relations.push({
      id: `infra_rel_${relSeq}`,
      source,
      target,
      title,
      technology,
      kind: null,
      line,
      sourceLocation: { file, line: lineNum },
    });
  };

  const k8sRecords: K8sRecord[] = [];
  const composeGroupIds: Fqn[] = [];
  const k8sNamespaceIds = new Set<Fqn>();

  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const docs = parseMiniYamlDocuments(text);
    for (const doc of docs) {
      if (doc.kind !== "map") continue;

      // 1. Docker Compose document
      const servicesNode = yamlGet(doc, "services");
      if (servicesNode && servicesNode.kind === "map") {
        const composeName =
          yamlScalar(yamlGet(doc, "name")) ??
          basename(file, extname(file));
        const sysId = asFqn(`compose_${slug(composeName)}`);
        if (!elements[sysId]) {
          composeGroupIds.push(sysId);
          elements[sysId] = {
            id: sysId,
            parentId: null,
            childIds: [],
            kind: "system",
            title: `Compose: ${composeName}`,
            technology: "Docker Compose",
            description: basename(file),
            tags: ["compose"],
            links: [],
            style: { shape: "rectangle", color: "primary", border: "solid" },
            sourceLocation: { file, line: servicesNode.line },
          };
          ensureChild(null, sysId);
        }

        const svcFqnByName = new Map<string, Fqn>();
        const pendingDeps: Array<{
          readonly fromSvc: string;
          readonly toSvc: string;
          readonly label: string;
          readonly line: number;
        }> = [];

        for (const [svcName, entry] of servicesNode.entries) {
          const svcId = asFqn(`${sysId}.${slug(svcName)}`);
          svcFqnByName.set(svcName, svcId);
          const image = yamlScalar(yamlGet(entry.value, "image"));
          const buildNode = yamlGet(entry.value, "build");
          const tech =
            image ??
            (buildNode ? "Custom Dockerfile" : "Container Service");
          const inferred = inferInfraShape(`${svcName} ${image ?? ""}`);
          const portsNode = yamlGet(entry.value, "ports");
          const portsText =
            portsNode?.kind === "seq"
              ? portsNode.items
                  .map((p) => yamlScalar(p))
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(", ")
              : "";

          elements[svcId] = {
            id: svcId,
            parentId: sysId,
            childIds: [],
            kind: "service",
            title: svcName,
            technology: tech,
            description: portsText ? `Ports: ${portsText}` : null,
            tags: ["docker"],
            links: [],
            style: {
              shape: inferred.shape,
              color: inferred.color,
              border: "solid",
            },
            sourceLocation: { file, line: entry.line },
          };
          ensureChild(sysId, svcId);

          const depsNode = yamlGet(entry.value, "depends_on");
          if (depsNode?.kind === "seq") {
            for (const item of depsNode.items) {
              const target = yamlScalar(item);
              if (target) {
                pendingDeps.push({
                  fromSvc: svcName,
                  toSvc: target,
                  label: "depends_on",
                  line: item.line,
                });
              }
            }
          } else if (depsNode?.kind === "map") {
            for (const [depName, depEntry] of depsNode.entries) {
              const cond = yamlScalar(yamlGet(depEntry.value, "condition"));
              pendingDeps.push({
                fromSvc: svcName,
                toSvc: depName,
                label: cond ? `depends_on (${cond})` : "depends_on",
                line: depEntry.line,
              });
            }
          }

          const linksNode = yamlGet(entry.value, "links");
          if (linksNode?.kind === "seq") {
            for (const item of linksNode.items) {
              const rawTarget = yamlScalar(item);
              const target = rawTarget?.split(":")[0];
              if (target) {
                pendingDeps.push({
                  fromSvc: svcName,
                  toSvc: target,
                  label: "link",
                  line: item.line,
                });
              }
            }
          }
        }

        for (const dep of pendingDeps) {
          const src = svcFqnByName.get(dep.fromSvc);
          const dst = svcFqnByName.get(dep.toSvc);
          if (src && dst) {
            addRelation(src, dst, dep.label, "Docker Network", "solid", file, dep.line);
          }
        }
        continue;
      }

      // 2. Kubernetes manifest document
      const apiVersion = yamlScalar(yamlGet(doc, "apiVersion"));
      const kind = yamlScalar(yamlGet(doc, "kind"));
      const metadata = yamlGet(doc, "metadata");
      const name = yamlScalar(yamlGet(metadata, "name"));
      if (!apiVersion || !kind || !name) continue;

      const namespace = yamlScalar(yamlGet(metadata, "namespace")) ?? "default";
      const nsId = asFqn(`k8s_${slug(namespace)}`);
      if (!elements[nsId]) {
        k8sNamespaceIds.add(nsId);
        elements[nsId] = {
          id: nsId,
          parentId: null,
          childIds: [],
          kind: "system",
          title: `K8s Namespace: ${namespace}`,
          technology: "Kubernetes",
          description: null,
          tags: ["kubernetes"],
          links: [],
          style: { shape: "rectangle", color: "indigo", border: "solid" },
          sourceLocation: { file, line: doc.line },
        };
        ensureChild(null, nsId);
      }

      const resId = asFqn(`${nsId}.${slug(kind)}_${slug(name)}`);
      const spec = yamlGet(doc, "spec");
      const template = yamlGet(spec, "template");
      const podMeta = yamlGet(template, "metadata");
      const podLabels = yamlStringMap(yamlGet(podMeta, "labels"));

      // Extract primary container image if workload
      let primaryImage: string | null = null;
      const containers = yamlGet(yamlGet(template, "spec"), "containers");
      if (containers?.kind === "seq" && containers.items[0]) {
        primaryImage = yamlScalar(yamlGet(containers.items[0], "image"));
      }

      const inferred = inferInfraShape(`${kind} ${name} ${primaryImage ?? ""}`);
      const nameEntry = yamlGetEntry(metadata, "name");
      const lineNum = nameEntry?.line ?? doc.line;

      elements[resId] = {
        id: resId,
        parentId: nsId,
        childIds: [],
        kind: kind.toLowerCase(),
        title: `${name}`,
        technology: primaryImage ? `${kind} · ${primaryImage}` : kind,
        description: `${apiVersion} / ${kind}`,
        tags: ["kubernetes", kind.toLowerCase()],
        links: [],
        style: {
          shape: inferred.shape,
          color: inferred.color,
          border: kind === "ConfigMap" || kind === "Secret" ? "dashed" : "solid",
        },
        sourceLocation: { file, line: lineNum },
      };
      ensureChild(nsId, resId);

      k8sRecords.push({
        kind,
        name,
        namespace,
        fqn: resId,
        doc,
        file,
        line: lineNum,
        podLabels,
      });
    }
  }

  // Wire K8s relationships (Ingress -> Service, Service -> Workload, Workload -> ConfigMap/Secret)
  const k8sByKey = new Map<string, K8sRecord>();
  for (const rec of k8sRecords) {
    k8sByKey.set(`${rec.namespace}:${rec.kind}:${rec.name}`, rec);
  }

  for (const rec of k8sRecords) {
    const spec = yamlGet(rec.doc, "spec");
    if (rec.kind === "Ingress") {
      const rules = yamlGet(spec, "rules");
      if (rules?.kind === "seq") {
        for (const rule of rules.items) {
          const paths = yamlGet(yamlGet(rule, "http"), "paths");
          if (paths?.kind !== "seq") continue;
          for (const pathItem of paths.items) {
            const svcName = yamlScalar(
              yamlGet(yamlGet(yamlGet(pathItem, "backend"), "service"), "name"),
            );
            const pathStr = yamlScalar(yamlGet(pathItem, "path")) ?? "/";
            if (!svcName) continue;
            const targetSvc = k8sByKey.get(`${rec.namespace}:Service:${svcName}`);
            if (targetSvc) {
              addRelation(
                rec.fqn,
                targetSvc.fqn,
                `route ${pathStr}`,
                "HTTP Ingress",
                "solid",
                rec.file,
                pathItem.line,
              );
            }
          }
        }
      }
    } else if (rec.kind === "Service") {
      const selector = yamlStringMap(yamlGet(spec, "selector"));
      const selEntries = Object.entries(selector);
      if (selEntries.length > 0) {
        for (const candidate of k8sRecords) {
          if (candidate.namespace !== rec.namespace) continue;
          if (
            candidate.kind !== "Deployment" &&
            candidate.kind !== "StatefulSet" &&
            candidate.kind !== "DaemonSet"
          ) {
            continue;
          }
          const matches = selEntries.every(
            ([k, v]) => candidate.podLabels[k] === v,
          );
          if (matches) {
            addRelation(
              rec.fqn,
              candidate.fqn,
              "selects pods",
              "ClusterIP",
              "solid",
              rec.file,
              rec.line,
            );
          }
        }
      }
    } else if (
      rec.kind === "Deployment" ||
      rec.kind === "StatefulSet" ||
      rec.kind === "DaemonSet" ||
      rec.kind === "Job"
    ) {
      const containers = yamlGet(yamlGet(yamlGet(spec, "template"), "spec"), "containers");
      if (containers?.kind === "seq") {
        for (const c of containers.items) {
          const envFrom = yamlGet(c, "envFrom");
          if (envFrom?.kind === "seq") {
            for (const ef of envFrom.items) {
              const cmName = yamlScalar(yamlGet(yamlGet(ef, "configMapRef"), "name"));
              const secName = yamlScalar(yamlGet(yamlGet(ef, "secretRef"), "name"));
              if (cmName) {
                const cm = k8sByKey.get(`${rec.namespace}:ConfigMap:${cmName}`);
                if (cm) {
                  addRelation(rec.fqn, cm.fqn, "envFrom", "ConfigMap", "dashed", rec.file, ef.line);
                }
              }
              if (secName) {
                const sec = k8sByKey.get(`${rec.namespace}:Secret:${secName}`);
                if (sec) {
                  addRelation(rec.fqn, sec.fqn, "envFrom", "Secret", "dashed", rec.file, ef.line);
                }
              }
            }
          }
          const env = yamlGet(c, "env");
          if (env?.kind === "seq") {
            for (const ev of env.items) {
              const vf = yamlGet(ev, "valueFrom");
              const cmName = yamlScalar(yamlGet(yamlGet(vf, "configMapKeyRef"), "name"));
              const secName = yamlScalar(yamlGet(yamlGet(vf, "secretKeyRef"), "name"));
              if (cmName) {
                const cm = k8sByKey.get(`${rec.namespace}:ConfigMap:${cmName}`);
                if (cm) {
                  addRelation(rec.fqn, cm.fqn, "reads config", "ConfigMap", "dashed", rec.file, ev.line);
                }
              }
              if (secName) {
                const sec = k8sByKey.get(`${rec.namespace}:Secret:${secName}`);
                if (sec) {
                  addRelation(rec.fqn, sec.fqn, "reads secret", "Secret", "dashed", rec.file, ev.line);
                }
              }
            }
          }
        }
      }
    }
  }

  // Finalize childIds
  for (const [parentId, kids] of childLists) {
    const el = elements[parentId];
    if (el) {
      elements[parentId] = { ...el, childIds: kids };
    }
  }

  const allGroups = [...composeGroupIds, ...k8sNamespaceIds].sort();
  const presets: PresetBookmark[] =
    allGroups.length > 0
      ? [
          {
            id: "infra_expanded",
            title: "All Services & Workloads",
            expandedIds: allGroups,
            rootScope: null,
          },
        ]
      : [];

  return {
    version: 1,
    elements,
    rootIds,
    relations,
    presets,
  };
}
