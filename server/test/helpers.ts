import type { CityGraph, Edge, FileNode } from '@codeverse/shared';
import type { RepoEntry } from '../src/clone/source.ts';
import { memorySource } from '../src/clone/source.ts';
import { config } from '../src/config.ts';
import { analyzeSource } from '../src/graph/analyze.ts';

const repo = { owner: 'acme', name: 'demo', url: 'https://github.com/acme/demo' };

export const analyzeFiles = (
  files: Record<string, string | Buffer>, options: { includeTests?: boolean; extra?: RepoEntry[]; maxFileBytes?: number } = {},
): Promise<CityGraph> =>
  analyzeSource(memorySource(files, options.extra), repo, 'a'.repeat(40), options.includeTests ?? false, {
    ...config, ...(options.maxFileBytes && { maxFileBytes: options.maxFileBytes }),
  });

export const file = (graph: CityGraph, id: string): FileNode => {
  const node = graph.nodes.find((n) => n.id === id);
  if (node?.kind !== 'file') throw new Error(`no file ${id}`);
  return node;
};

/** Edges as short strings: "a.ts -imports-> b.ts". INFERRED ones end with "?". */
export const arrows = (graph: CityGraph): string[] => graph.edges.map(arrow);
const arrow = (e: Edge): string => `${e.source} -${e.kind}-> ${e.target}${e.status === 'INFERRED' ? ' ?' : ''}`;
