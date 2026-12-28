import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type CityGraph, SCHEMA_VERSION } from '@codeverse/shared';
import { ANALYZER_VERSION } from '../adapters/index.ts';
import type { RepoRef } from '../clone/url.ts';

/** Also the file name. Holds everything that changes the result. "~" cannot appear in GitHub names. */
export const graphIdFor = (repo: RepoRef, commit: string, includeTests: boolean): string =>
  [repo.owner.toLowerCase(), repo.name.toLowerCase(), commit, includeTests ? 'tests' : 'notests', `a${ANALYZER_VERSION}`, `s${SCHEMA_VERSION}`].join('~');

const GRAPH_ID = /^[a-z0-9-]+~[a-z0-9._-]+~[0-9a-f]{40,64}~(tests|notests)~a\d+~s\d+$/;

/** Graph as JSON text, or null if there is none. Ids that could leave the cache folder are refused. */
export async function readGraph(cacheDir: string, graphId: string): Promise<string | null> {
  if (!GRAPH_ID.test(graphId)) return null;
  return readFile(path.join(cacheDir, `${graphId}.json`), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

export async function writeGraph(cacheDir: string, graphId: string, graph: CityGraph): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  const file = path.join(cacheDir, `${graphId}.json`);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, JSON.stringify(graph));
  await rename(temp, file); // readers never see a half-written graph
}
