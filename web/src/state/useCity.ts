import type { AnalyzeRequest, CityGraph, JobState } from '@codeverse/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { syntheticGraph } from '../city/synthetic.ts';
import { analyze, loadGraph } from './api.ts';

export interface City { graph: CityGraph; graphId: string | null; cached: boolean }

/**
 * The open city and the analysis in progress. The graph id is kept in the URL
 * hash, so a reload shows the same city. "#synthetic" or "#synthetic=500" opens a made-up one.
 */
export function useCity() {
  const [city, setCity] = useState<City | null>(null);
  const [job, setJob] = useState<JobState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const openId = useRef('');

  const run = useCallback(async (work: (signal: AbortSignal) => Promise<City>) => {
    running.current?.abort();
    const abort = running.current = new AbortController();
    setBusy(true);
    setError(null);
    setJob(null);
    try {
      const next = await work(abort.signal);
      if (abort.signal.aborted) return;
      setCity(next);
      if (next.graphId) {
        openId.current = next.graphId;
        location.hash = next.graphId;
      }
    } catch (reason) {
      if (abort.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      if (id === openId.current) return;
      openId.current = id;
      const synthetic = /^synthetic(?:=(\d{1,5}))?$/.exec(id);
      if (synthetic) void run(async () => ({ graph: syntheticGraph(Number(synthetic[1] ?? 3000)), graphId: null, cached: false }));
      else if (id) void run(async (signal) => ({ graph: await loadGraph(id, signal), graphId: id, cached: true }));
      else setCity(null);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => {
      window.removeEventListener('hashchange', open);
      running.current?.abort();
      openId.current = '';
    };
  }, [run]);

  const submit = useCallback((input: AnalyzeRequest) => void run((signal) => analyze(input, setJob, signal)), [run]);
  return { city, job, busy, error, submit };
}
