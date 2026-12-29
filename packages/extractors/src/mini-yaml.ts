export interface YamlScalarNode {
  readonly kind: "scalar";
  readonly value: string;
  readonly line: number;
}

export interface YamlSeqNode {
  readonly kind: "seq";
  readonly items: YamlNode[];
  readonly line: number;
}

export interface YamlMapEntry {
  readonly key: string;
  readonly value: YamlNode;
  readonly line: number;
}

export interface YamlMapNode {
  readonly kind: "map";
  readonly entries: Map<string, YamlMapEntry>;
  readonly line: number;
}

export type YamlNode = YamlScalarNode | YamlSeqNode | YamlMapNode;

interface RawLine {
  readonly indent: number;
  readonly text: string;
  readonly line: number;
}

function stripInlineComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && raw[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(raw[i - 1]!)) {
        return raw.slice(0, i).trimEnd();
      }
    }
  }
  return raw.trimEnd();
}

function unquote(raw: string): string {
  const s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s.slice(1, -1);
  }
  return s;
}

function splitTopLevelCommas(raw: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      cur += ch;
      if (ch === quote && raw[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
      cur += ch;
    } else if (ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === "," && depth === 0) {
      if (cur.trim().length > 0) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0) parts.push(cur.trim());
  return parts;
}

function findUnquotedColon(text: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === ":" && depth === 0) {
      const next = text[i + 1];
      if (next === undefined || /\s/.test(next)) {
        return i;
      }
    }
  }
  return -1;
}

function parseInlineValue(raw: string, line: number): YamlNode {
  const s = raw.trim();
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    const items = inner
      ? splitTopLevelCommas(inner).map((item) => parseInlineValue(item, line))
      : [];
    return { kind: "seq", items, line };
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const entries = new Map<string, YamlMapEntry>();
    if (inner) {
      for (const pair of splitTopLevelCommas(inner)) {
        const ci = findUnquotedColon(pair);
        if (ci > 0) {
          const k = unquote(pair.slice(0, ci));
          const v = parseInlineValue(pair.slice(ci + 1), line);
          entries.set(k, { key: k, value: v, line });
        }
      }
    }
    return { kind: "map", entries, line };
  }
  return { kind: "scalar", value: unquote(s), line };
}

function parseBlock(
  lines: readonly RawLine[],
  startIdx: number,
  minIndent: number,
): { readonly node: YamlNode; readonly nextIdx: number } {
  const first = lines[startIdx];
  if (!first) {
    return { node: { kind: "scalar", value: "", line: 1 }, nextIdx: startIdx };
  }

  // Block sequence
  if (first.text === "-" || first.text.startsWith("- ")) {
    const seqIndent = first.indent;
    const items: YamlNode[] = [];
    let i = startIdx;
    while (i < lines.length) {
      const cur = lines[i]!;
      if (cur.indent < seqIndent) break;
      if (cur.indent > seqIndent) break;
      if (!(cur.text === "-" || cur.text.startsWith("- "))) break;

      const afterDash = cur.text.slice(1).trim();
      if (afterDash.length === 0) {
        i += 1;
        if (i < lines.length && lines[i]!.indent > seqIndent) {
          const child = parseBlock(lines, i, lines[i]!.indent);
          items.push(child.node);
          i = child.nextIdx;
        } else {
          items.push({ kind: "scalar", value: "", line: cur.line });
        }
        continue;
      }

      // Inline map item starting on the same line as `- key: val`
      const colonIdx = findUnquotedColon(afterDash);
      if (colonIdx > 0) {
        const itemIndent = seqIndent + 2;
        const synthetic: RawLine = {
          indent: itemIndent,
          text: afterDash,
          line: cur.line,
        };
        const subLines: RawLine[] = [synthetic];
        let j = i + 1;
        while (j < lines.length && lines[j]!.indent >= itemIndent) {
          subLines.push(lines[j]!);
          j += 1;
        }
        const parsedMap = parseBlock(subLines, 0, itemIndent);
        items.push(parsedMap.node);
        i = j;
      } else {
        items.push(parseInlineValue(afterDash, cur.line));
        i += 1;
      }
    }
    return { node: { kind: "seq", items, line: first.line }, nextIdx: i };
  }

  // Block mapping
  const mapIndent = Math.max(minIndent, first.indent);
  const entries = new Map<string, YamlMapEntry>();
  let i = startIdx;
  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.indent < mapIndent) break;
    if (cur.indent > mapIndent) {
      i += 1;
      continue;
    }
    if (cur.text === "-" || cur.text.startsWith("- ")) break;

    const colonIdx = findUnquotedColon(cur.text);
    if (colonIdx <= 0) {
      i += 1;
      continue;
    }

    const key = unquote(cur.text.slice(0, colonIdx));
    const valPart = cur.text.slice(colonIdx + 1).trim();

    if (valPart === "|" || valPart === ">" || valPart === "|-" || valPart === ">-") {
      // Multi-line block scalar
      const scalarLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j]!.indent > mapIndent) {
        scalarLines.push(lines[j]!.text);
        j += 1;
      }
      entries.set(key, {
        key,
        value: {
          kind: "scalar",
          value: scalarLines.join("\n"),
          line: cur.line,
        },
        line: cur.line,
      });
      i = j;
      continue;
    }

    if (valPart.length > 0) {
      entries.set(key, {
        key,
        value: parseInlineValue(valPart, cur.line),
        line: cur.line,
      });
      i += 1;
      continue;
    }

    // Nested block under key
    i += 1;
    if (i < lines.length) {
      const next = lines[i]!;
      const nextIsAlignedSeq =
        next.indent === mapIndent &&
        (next.text === "-" || next.text.startsWith("- "));
      if (next.indent > mapIndent || nextIsAlignedSeq) {
        const child = parseBlock(lines, i, next.indent);
        entries.set(key, { key, value: child.node, line: cur.line });
        i = child.nextIdx;
        continue;
      }
    }
    entries.set(key, {
      key,
      value: { kind: "scalar", value: "", line: cur.line },
      line: cur.line,
    });
  }

  return { node: { kind: "map", entries, line: first.line }, nextIdx: i };
}

/**
 * Zero-dependency indentation-aware multi-document YAML parser preserving 1-based line numbers.
 * Runs identically in Node.js and Bun without external packages.
 */
export function parseMiniYamlDocuments(source: string): YamlNode[] {
  const rawLines = source.split(/\r?\n/);
  const docChunks: RawLine[][] = [];
  let current: RawLine[] = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx]!;
    const trimmed = raw.trim();
    if (trimmed === "---" || trimmed.startsWith("--- ")) {
      if (current.length > 0) {
        docChunks.push(current);
        current = [];
      }
      continue;
    }
    if (trimmed === "...") {
      if (current.length > 0) {
        docChunks.push(current);
        current = [];
      }
      continue;
    }

    const stripped = stripInlineComment(raw);
    if (stripped.trim().length === 0) continue;

    let indent = 0;
    while (indent < stripped.length && stripped[indent] === " ") {
      indent += 1;
    }
    current.push({
      indent,
      text: stripped.slice(indent),
      line: idx + 1,
    });
  }
  if (current.length > 0) {
    docChunks.push(current);
  }

  const docs: YamlNode[] = [];
  for (const chunk of docChunks) {
    if (chunk.length === 0) continue;
    const { node } = parseBlock(chunk, 0, chunk[0]!.indent);
    docs.push(node);
  }
  return docs;
}

export function yamlGet(node: YamlNode | undefined, key: string): YamlNode | undefined {
  if (!node || node.kind !== "map") return undefined;
  return node.entries.get(key)?.value;
}

export function yamlGetEntry(
  node: YamlNode | undefined,
  key: string,
): YamlMapEntry | undefined {
  if (!node || node.kind !== "map") return undefined;
  return node.entries.get(key);
}

export function yamlScalar(node: YamlNode | undefined): string | null {
  if (!node || node.kind !== "scalar") return null;
  const trimmed = node.value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function yamlStringMap(node: YamlNode | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!node || node.kind !== "map") return out;
  for (const [k, entry] of node.entries) {
    if (entry.value.kind === "scalar") {
      out[k] = entry.value.value;
    }
  }
  return out;
}
