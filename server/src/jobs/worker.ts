import { parentPort, workerData } from 'node:worker_threads';
import type { JobState } from '@codeverse/shared';
import type { RepoRef } from '../clone/url.ts';
import type { Config } from '../config.ts';
import { UserError } from '../errors.ts';
import { analyzeRepo } from './analyzeRepo.ts';

export interface WorkerInput { repo: RepoRef; includeTests: boolean; config: Config }
export type WorkerMessage = Partial<JobState>;

const { repo, includeTests, config } = workerData as WorkerInput;
const port = parentPort!;
const send = (message: WorkerMessage) => port.postMessage(message);

// The parent asks us to stop instead of killing the thread, so the clone gets cleaned up.
const abort = new AbortController();
port.once('message', () => abort.abort());

let lastPhase = '';
let lastSent = 0;
try {
  const result = await analyzeRepo(repo, includeTests, config, abort.signal, (phase, done, total) => {
    const now = Date.now();
    if (phase === lastPhase && now - lastSent < 100) return;
    lastPhase = phase;
    lastSent = now;
    send({ phase, done, total });
  });
  send({ phase: 'done', ...result });
} catch (error) {
  if (!(error instanceof UserError) && !abort.signal.aborted) console.error(error);
  send({ phase: 'failed', error: error instanceof UserError ? error.message : 'Something went wrong. See the server log.' });
}
port.close();
