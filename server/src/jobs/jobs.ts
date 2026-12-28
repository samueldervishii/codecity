import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { JobState } from '@codeverse/shared';
import type { RepoRef } from '../clone/url.ts';
import type { Config } from '../config.ts';
import type { WorkerInput, WorkerMessage } from './worker.ts';

const MAX_RUNNING = 2;
const MAX_REMEMBERED = 100;

interface Job { state: JobState; key: string; input: WorkerInput; worker?: Worker; exited?: Promise<unknown> }

/** Runs analyses in worker threads, so parsing never blocks the API. */
export class Jobs {
  readonly #config: Config;
  readonly #jobs = new Map<string, Job>();
  #closed = false;

  constructor(config: Config) {
    this.#config = config;
  }

  get(jobId: string): JobState | undefined {
    return this.#jobs.get(jobId)?.state;
  }

  /** Starts an analysis, or joins the one already running for the same repo and settings. */
  start(repo: RepoRef, includeTests: boolean): JobState {
    const key = `${repo.url.toLowerCase()} ${includeTests}`;
    for (const job of this.#jobs.values()) if (job.key === key && !isOver(job)) return job.state;
    const state: JobState = {
      jobId: randomUUID(), phase: 'queued', done: 0, total: 0, error: null, graphId: null, cached: false,
    };
    this.#jobs.set(state.jobId, { state, key, input: { repo, includeTests, config: this.#config } });
    for (const [id, job] of this.#jobs) if (this.#jobs.size > MAX_REMEMBERED && isOver(job)) this.#jobs.delete(id);
    this.#next();
    return state;
  }

  #next(): void {
    if (this.#closed) return;
    const active = [...this.#jobs.values()].filter((job) => job.worker);
    const waiting = [...this.#jobs.values()].find((job) => job.state.phase === 'queued' && !job.worker);
    if (!waiting || active.length >= MAX_RUNNING) return;
    this.#run(waiting);
    this.#next();
  }

  #run(job: Job): void {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: job.input });
    job.worker = worker;
    worker.on('message', (message: WorkerMessage) => Object.assign(job.state, message));
    worker.on('error', (error) => console.error('Analysis worker crashed:', error));
    job.exited = new Promise<void>((resolve) => worker.once('exit', () => {
      if (!isOver(job)) Object.assign(job.state, { phase: 'failed', error: 'The analysis stopped unexpectedly. See the server log.' });
      job.worker = undefined;
      resolve();
      this.#next();
    }));
  }

  /** Stops running analyses and waits for their temp folders to be removed. */
  async close(): Promise<void> {
    this.#closed = true;
    const running = [...this.#jobs.values()].filter((job) => job.worker);
    for (const job of running) job.worker?.postMessage('stop');
    await Promise.race([Promise.all(running.map((job) => job.exited)), new Promise((r) => setTimeout(r, 5000).unref())]);
  }
}

const isOver = (job: Job): boolean => job.state.phase === 'done' || job.state.phase === 'failed';
