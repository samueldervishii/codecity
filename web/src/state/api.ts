import type { AnalyzeRequest, CityGraph, JobState } from '@codeverse/shared';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new Error('The CodeVerse server is not reachable. Is it running?');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) throw new Error(body?.error ?? `The server answered ${response.status}. Is it running?`);
  return body as T;
}

export const graphUrl = (graphId: string): string => `/api/graphs/${encodeURIComponent(graphId)}`;

export const loadGraph = (graphId: string, signal: AbortSignal): Promise<CityGraph> => request<CityGraph>(graphUrl(graphId), { signal });

/** Runs an analysis to the end, reporting progress, and returns the graph. */
export async function analyze(
  input: AnalyzeRequest, onProgress: (job: JobState) => void, signal: AbortSignal,
): Promise<{ graphId: string; cached: boolean; graph: CityGraph }> {
  let job = await request<JobState>('/api/analyses', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal,
  });
  while (job.phase !== 'done' && job.phase !== 'failed') {
    onProgress(job);
    await new Promise((resolve) => setTimeout(resolve, 300));
    job = await request<JobState>(`/api/analyses/${job.jobId}`, { signal });
  }
  if (job.graphId === null) throw new Error(job.error ?? 'The analysis failed.');
  return { graphId: job.graphId, cached: job.cached, graph: await loadGraph(job.graphId, signal) };
}
