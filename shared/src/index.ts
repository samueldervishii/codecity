/** Bump when the shape of CityGraph changes. Part of the cache key. */
export const SCHEMA_VERSION = 1;

export type EdgeStatus = 'CONFIRMED' | 'INFERRED';
/**
 * uses: names something from the other file without importing it, as Java allows inside a package.
 * references: only points at the file, such as the URL of a worker script.
 */
export type EdgeKind = 'imports' | 'extends' | 'implements' | 'uses' | 'references' | 'http';

/** Building silhouettes the city can draw. An adapter picks one of them. */
export type ShapeId = 'setback' | 'slab' | 'cylinder' | 'octagon' | 'block';

export interface LanguageInfo {
  id: string;
  label: string;
  color: string;
  shape: ShapeId;
}

/** Language of the plain gray buildings: no adapter, failed parse, or too large. */
export const OTHER_LANGUAGE: LanguageInfo = { id: 'other', label: 'Other', color: '#6b7280', shape: 'block' };

/** Id of the root folder. All other ids are paths relative to it. */
export const ROOT_ID = '.';

export interface CityGraph {
  schemaVersion: number;
  analyzerVersion: number;
  repo: { owner: string; name: string; url: string; commit: string };
  options: { includeTests: boolean };
  languages: (LanguageInfo & { files: number; loc: number })[];
  nodes: (FolderNode | FileNode)[];
  edges: Edge[];
  skipped: SkippedEntry[];
  unresolved: UnresolvedImport[];
}

export interface FolderNode {
  kind: 'folder';
  id: string;
  name: string;
  /** null only for the root folder. */
  parent: string | null;
}

export interface FileNode {
  kind: 'file';
  id: string;
  name: string;
  parent: string;
  language: string;
  /** null means "not measured", never zero. */
  metrics: { loc: number | null; functions: number | null; complexity: number | null };
  classes: ClassInfo[];
  functions: FunctionInfo[];
  routes: RouteInfo[];
  /** Every HTTP call found, also those that match no route. */
  httpCalls: HttpCallInfo[];
  /** External packages this file imports. */
  externals: string[];
  /** Why this building is incomplete, if it is. */
  warning: string | null;
}

export interface ClassInfo { name: string; kind: 'class' | 'interface' | 'enum' | 'record'; line: number }
export interface FunctionInfo { name: string; line: number; complexity: number }
export interface RouteInfo { method: string; path: string; line: number }

export interface HttpCallInfo {
  /** null when the method is only known at run time. */
  method: string | null;
  /** URL as written. Run-time parts are in braces: "/api/items/{id}". */
  url: string;
  line: number;
  /** File that serves the matching route, or null if none was matched. */
  target: string | null;
}

/** One edge per source, target and kind. */
export interface Edge {
  kind: EdgeKind;
  source: string;
  target: string;
  /** CONFIRMED if any occurrence is. */
  status: EdgeStatus;
  occurrences: { line: number; status: EdgeStatus; detail?: string }[];
}

export interface SkippedEntry {
  /** A file, or a whole folder when it ends with "/". */
  path: string;
  reason: string;
  /** Number of source files behind this entry. */
  files: number;
}

export interface UnresolvedImport {
  file: string;
  line: number;
  specifier: string;
  reason: 'not found' | 'target was skipped' | 'computed at run time';
}

// ---- API ----

export interface AnalyzeRequest { url: string; includeTests?: boolean }

export type JobPhase = 'queued' | 'resolving' | 'cloning' | 'scanning' | 'parsing' | 'linking' | 'done' | 'failed';

export interface JobState {
  jobId: string;
  phase: JobPhase;
  /** Progress inside the current phase. total is 0 when it is unknown. */
  done: number;
  total: number;
  error: string | null;
  graphId: string | null;
  cached: boolean;
}
