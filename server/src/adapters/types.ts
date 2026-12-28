import type { ClassInfo, EdgeStatus, FunctionInfo, LanguageInfo, UnresolvedImport } from '@codeverse/shared';

export interface SourceFile { path: string; text: string }

/**
 * Everything one file says about itself. Plain data, no I/O and no knowledge of
 * other files. Linking files together happens later, through a Resolver.
 */
export interface FileFacts {
  classes: ClassInfo[];
  functions: FunctionInfo[];
  complexity: number;
  refs: RawRef[];
  /** Names this file brings in, used to follow symbols across files. */
  bindings: Binding[];
  /** Names this file offers, including re-exports. */
  exports: ExportFact[];
  /** Where imported names are used. Attributes generated-client calls to their callers. */
  uses: UseFact[];
  routes: RouteFact[];
  mounts: MountFact[];
  httpCalls: HttpCallFact[];
  /** Preconfigured HTTP clients created here, such as axios.create({ baseURL }). */
  httpClients: { name: string; baseUrl: string }[];
  syntaxErrors: number;
}

export type RawRef =
  /** specifier is null when it is computed at run time; text is what to show. */
  | { kind: 'imports' | 'references'; specifier: string | null; text: string; line: number }
  | { kind: 'extends' | 'implements' | 'references'; symbol: string; line: number };

/** `import { imported as local } from specifier`. '*' is the whole module. */
export interface Binding { local: string; imported: string; specifier: string }

/**
 * `local` is the name inside this file. With `from`, the symbol is re-exported
 * from another module and `local` is its name there. name '*' re-exports all.
 */
export interface ExportFact { name: string; local: string; from?: string }

export interface UseFact { local: string; member: string | null; line: number }

export interface RouteFact { method: string; path: string; line: number; router: string | null }

/** `router.use(prefix, child)` or `app.include_router(child, prefix)`. */
export interface MountFact {
  router: string;
  prefix: string;
  child: { local: string } | { specifier: string };
  line: number;
}

export interface HttpCallFact {
  method: string | null;
  /** URL as written, with run-time parts in braces. */
  url: string;
  line: number;
  /** Enclosing named functions, outermost first: ["ItemsService.readItems"]. */
  scopes: string[];
  /**
   * Set when the call goes through an imported name, as in `api.get('/x')`.
   * It only counts as an HTTP call if that name turns out to be an HTTP client.
   */
  viaBinding?: string;
}

/** What a resolver may look at: all paths in the repo, config files, and facts. */
export interface ProjectIndex {
  paths: ReadonlySet<string>;
  configs: ReadonlyMap<string, string>;
  facts: ReadonlyMap<string, FileFacts>;
}

export type Resolution =
  | { type: 'file'; path: string; status: EdgeStatus }
  /** A guess: the files that a build step may put where the import points. Never CONFIRMED. */
  | { type: 'merged'; paths: string[]; detail: string }
  | { type: 'external'; name: string }
  | { type: 'unresolved'; reason: UnresolvedImport['reason'] }
  /** Nothing worth reporting, such as a base class declared in the same file. */
  | { type: 'ignored' };

export interface Resolver {
  resolve(ref: RawRef, from: string): Resolution;
  /** File and name where a symbol visible in `from` is really declared. */
  resolveSymbol(name: string, from: string): { path: string; symbol: string } | null;
}

/** The only thing to write to support another language. */
export interface LanguageAdapter {
  language: LanguageInfo;
  /** With the dot: ".ts". */
  extensions: string[];
  /** Extra test-file naming conventions, matched against the file name. */
  testFile?: RegExp;
  /** Files the resolver needs to read, such as tsconfig.json. */
  isConfigFile?(path: string): boolean;
  /** True for a generated file worth keeping because it calls an HTTP API. */
  isGeneratedClient?(text: string): boolean;
  init(): Promise<void>;
  /** Throws ParseFailure when the file cannot be read as this language. */
  parse(file: SourceFile, timeoutMs: number): FileFacts;
  createResolver(project: ProjectIndex): Resolver;
}

export class ParseFailure extends Error {}

export const emptyFacts = (): FileFacts => ({
  classes: [], functions: [], complexity: 0, refs: [], bindings: [], exports: [],
  uses: [], routes: [], mounts: [], httpCalls: [], httpClients: [], syntaxErrors: 0,
});
