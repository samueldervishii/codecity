import type { CityGraph, EdgeKind, FileNode } from '@codeverse/shared';

/** A file connected to the one in the panel. */
export interface FileLink {
  id: string;
  name: string;
  folder: string;
  /** How they are connected, "imports" first. */
  kinds: EdgeKind[];
  /** Line of the first mention, in the file that has the dependency. */
  line: number;
  /** For links that no occurrence confirms: why they are a guess. */
  inferred: string[] | null;
}

export interface FileDetailsData { file: FileNode; imports: FileLink[]; usedBy: FileLink[] }

/** Everything the panel shows about one file. */
export function detailsOf(graph: Pick<CityGraph, 'nodes' | 'edges'>, id: string): FileDetailsData {
  const file = graph.nodes.find((n): n is FileNode => n.kind === 'file' && n.id === id)!;
  return { file, imports: links(graph, id, 'source', 'target'), usedBy: links(graph, id, 'target', 'source') };
}

function links(graph: Pick<CityGraph, 'edges'>, id: string, here: 'source' | 'target', there: 'source' | 'target'): FileLink[] {
  const found = new Map<string, FileLink>();
  for (const edge of graph.edges) {
    if (edge[here] !== id) continue;
    const other = edge[there];
    const guess = edge.status === 'INFERRED' ? [...new Set(edge.occurrences.flatMap((o) => o.detail ?? []))] : null;
    const line = Math.min(...edge.occurrences.map((o) => o.line));
    const known = found.get(other);
    if (!known) {
      const cut = other.lastIndexOf('/');
      found.set(other, { id: other, name: other.slice(cut + 1), folder: other.slice(0, Math.max(cut, 0)), kinds: [edge.kind], line, inferred: guess });
      continue;
    }
    known.kinds.push(edge.kind);
    known.kinds.sort((a, b) => Number(b === 'imports') - Number(a === 'imports'));
    known.line = Math.min(known.line, line);
    known.inferred = known.inferred && guess ? [...new Set([...known.inferred, ...guess])] : null;
  }
  return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Link to the analyzed commit, so that line numbers stay right. null for the made-up demo city. */
export function githubUrl(repo: CityGraph['repo'], file: string, line?: number): string | null {
  if (!repo.url) return null;
  return `${repo.url}/blob/${repo.commit}/${file.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`;
}
