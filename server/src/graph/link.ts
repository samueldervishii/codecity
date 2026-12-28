import type { CityGraph, Edge, EdgeKind, EdgeStatus, FileNode, HttpCallInfo, UnresolvedImport } from '@codeverse/shared';
import type { FileFacts, LanguageAdapter, ProjectIndex, RawRef, Resolver } from '../adapters/types.ts';
import { compare } from './scan.ts';

/** Connects files using each language's resolver. Fills in externals and HTTP calls on the nodes. */
export function link(
  files: FileNode[], owners: ReadonlyMap<string, LanguageAdapter>, project: ProjectIndex, sourcePaths: ReadonlySet<string>,
): Pick<CityGraph, 'edges' | 'unresolved'> {
  const resolvers = new Map<LanguageAdapter, Resolver>();
  const buildings = new Set(files.map((f) => f.id));
  const edges = new EdgeSet();
  const unresolved = new Map<string, UnresolvedImport>();

  for (const file of files) {
    const [adapter, facts] = [owners.get(file.id), project.facts.get(file.id)];
    if (!adapter || !facts) continue;
    let resolver = resolvers.get(adapter);
    if (!resolver) resolvers.set(adapter, resolver = adapter.createResolver(project));

    const externals = new Set<string>();
    for (const ref of facts.refs) {
      const target = resolver.resolve(ref, file.id);
      const label = labelOf(ref);
      if (target.type === 'external') externals.add(target.name);
      let reason: UnresolvedImport['reason'] | null = target.type === 'unresolved' ? target.reason : null;
      if (target.type === 'file') {
        if (buildings.has(target.path)) edges.add(ref.kind, file.id, target.path, ref.line, target.status, label);
        // Skipped source files are worth reporting. Images, JSON and the like are not.
        else if (sourcePaths.has(target.path)) reason = 'target was skipped';
      }
      if (target.type === 'files') {
        for (const { path, status, detail } of target.targets) {
          if (buildings.has(path)) edges.add(ref.kind, file.id, path, ref.line, status, detail ?? label);
        }
      }
      if (reason) unresolved.set(`${file.id}\0${ref.line}\0${label}`, { file: file.id, line: ref.line, specifier: label, reason });
    }
    file.externals = [...externals].sort(compare);
    file.httpCalls = httpCalls(facts, file.id, resolver, project);
  }
  return {
    edges: edges.list(),
    unresolved: [...unresolved.values()].sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.specifier, b.specifier)),
  };
}

const labelOf = (ref: RawRef): string => ('symbol' in ref ? ref.symbol : ref.text);

/** Keeps `imported.get('/x')` only when the imported name is really an HTTP client. */
function httpCalls(facts: FileFacts, file: string, resolver: Resolver, project: ProjectIndex): HttpCallInfo[] {
  return facts.httpCalls.flatMap(({ method, url, line, viaBinding }) => {
    if (viaBinding === undefined) return { method, url, line, target: null };
    const origin = resolver.resolveSymbol(viaBinding, file);
    const client = origin && project.facts.get(origin.path)?.httpClients.find((c) => c.name === origin.symbol);
    return client ? { method, url: client.baseUrl.replace(/\/$/, '') + url, line, target: null } : [];
  });
}

/** Merges duplicates into one edge per source, target and kind. */
export class EdgeSet {
  readonly #edges = new Map<string, Edge>();

  add(kind: EdgeKind, source: string, target: string, line: number, status: EdgeStatus, detail?: string): void {
    if (source === target) return;
    const key = `${source}\0${target}\0${kind}`;
    let edge = this.#edges.get(key);
    if (!edge) this.#edges.set(key, edge = { kind, source, target, status, occurrences: [] });
    if (status === 'CONFIRMED') edge.status = 'CONFIRMED';
    if (!edge.occurrences.some((o) => o.line === line && o.status === status && o.detail === detail)) {
      edge.occurrences.push({ line, status, ...(detail !== undefined && { detail }) });
    }
  }

  list(): Edge[] {
    const edges = [...this.#edges.values()];
    for (const edge of edges) edge.occurrences.sort((a, b) => a.line - b.line || compare(a.detail ?? '', b.detail ?? ''));
    return edges.sort((a, b) => compare(a.source, b.source) || compare(a.target, b.target) || compare(a.kind, b.kind));
  }
}
