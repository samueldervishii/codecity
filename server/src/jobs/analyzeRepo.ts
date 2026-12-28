import { graphIdFor, readGraph, writeGraph } from '../cache/graphs.ts';
import { remoteHead, withClone } from '../clone/git.ts';
import type { RepoRef } from '../clone/url.ts';
import type { Config } from '../config.ts';
import { analyzeSource, type Progress } from '../graph/analyze.ts';

/** The whole pipeline for one repo: find the commit, reuse the cache or clone and analyze. */
export async function analyzeRepo(
  repo: RepoRef, includeTests: boolean, config: Config, signal: AbortSignal, onProgress: Progress,
): Promise<{ graphId: string; cached: boolean }> {
  onProgress('resolving', 0, 0);
  const head = await remoteHead(repo.url, signal);
  const known = graphIdFor(repo, head, includeTests);
  if (await readGraph(config.cacheDir, known) !== null) return { graphId: known, cached: true };

  onProgress('cloning', 0, 100);
  return withClone(repo.url, config, signal, (percent) => onProgress('cloning', percent, 100), async (source, commit) => {
    const graph = await analyzeSource(source, repo, commit, includeTests, config, onProgress);
    const graphId = graphIdFor(repo, commit, includeTests); // the branch may have moved since ls-remote
    await writeGraph(config.cacheDir, graphId, graph);
    return { graphId, cached: false };
  });
}
