export type Fqn = string & { readonly __brand: "Fqn" };

export function asFqn(raw: string): Fqn {
  return raw as Fqn;
}

export type ElementShape =
  | "rectangle"
  | "cylinder"
  | "storage"
  | "queue"
  | "bucket"
  | "document"
  | "person"
  | "browser"
  | "mobile";

export type LineStyle = "solid" | "dashed" | "dotted";

export type BorderStyle = LineStyle | "none";

export interface SourceLocation {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
}

export interface ElementLink {
  readonly title: string | null;
  readonly url: string;
}

export interface ElementStyle {
  readonly shape: ElementShape;
  readonly color: string;
  readonly border: BorderStyle;
}

export interface ElementSpec {
  readonly id: Fqn;
  readonly parentId: Fqn | null;
  readonly childIds: readonly Fqn[];
  readonly kind: string;
  readonly title: string;
  readonly technology: string | null;
  readonly description: string | null;
  readonly tags: readonly string[];
  readonly links: readonly ElementLink[];
  readonly style: ElementStyle;
  readonly sourceLocation?: SourceLocation;
}

export interface AtomicRelation {
  readonly id: string;
  readonly source: Fqn;
  readonly target: Fqn;
  readonly title: string;
  readonly technology: string | null;
  readonly kind: string | null;
  readonly line: LineStyle;
  readonly sourceLocation?: SourceLocation;
}

export interface PresetBookmark {
  readonly id: string;
  readonly title: string;
  readonly expandedIds: readonly Fqn[];
  readonly rootScope: Fqn | null;
}

export interface ArchModel {
  readonly version: 1;
  readonly elements: Readonly<Record<Fqn, ElementSpec>>;
  readonly rootIds: readonly Fqn[];
  readonly relations: readonly AtomicRelation[];
  readonly presets: readonly PresetBookmark[];
}
