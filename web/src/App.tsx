import type { CityGraph, JobPhase, JobState } from '@codeverse/shared';
import { type FormEvent, useRef, useState } from 'react';
import { analyze, graphUrl } from './api.ts';

type Result = { graphId: string; cached: boolean; graph: CityGraph };

const PHASES: Record<JobPhase, string> = {
  queued: 'Queued', resolving: 'Looking up the latest commit', cloning: 'Cloning',
  scanning: 'Choosing files', parsing: 'Reading code', linking: 'Connecting files', done: 'Done', failed: 'Failed',
};

export function App() {
  const [url, setUrl] = useState('');
  const [includeTests, setIncludeTests] = useState(false);
  const [job, setJob] = useState<JobState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const running = useRef<AbortController | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    running.current?.abort();
    const abort = running.current = new AbortController();
    setBusy(true);
    setError(null);
    setResult(null);
    setJob(null);
    try {
      setResult(await analyze({ url, includeTests }, setJob, abort.signal));
    } catch (reason) {
      if (abort.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setBusy(false);
  }

  return (
    <main>
      <h1>CodeVerse</h1>
      <p className="lead">Turn a public GitHub repository into a city.</p>
      <form onSubmit={submit}>
        <input
          aria-label="GitHub repository URL" placeholder="https://github.com/owner/repo" value={url}
          onChange={(event) => setUrl(event.target.value)} spellCheck={false} autoFocus
        />
        <button disabled={busy || !url.trim()}>{busy ? 'Working…' : 'Analyze'}</button>
        <label><input type="checkbox" checked={includeTests} onChange={(event) => setIncludeTests(event.target.checked)} /> Include tests</label>
      </form>
      {busy && <Progress job={job} />}
      {error && <p className="error" role="alert">{error}</p>}
      {result && <Summary {...result} />}
    </main>
  );
}

function Progress({ job }: { job: JobState | null }) {
  const counted = job !== null && job.total > 0;
  return (
    <div className="progress" role="status">
      <progress max={counted ? job.total : undefined} value={counted ? job.done : undefined} />
      <span>{job ? PHASES[job.phase] : 'Starting'}{counted && ` ${job.done} / ${job.total}${job.phase === 'cloning' ? ' %' : ''}`}</span>
    </div>
  );
}

function Summary({ graph, graphId, cached }: Result) {
  const files = graph.nodes.filter((n) => n.kind === 'file');
  const kinds = Map.groupBy(graph.edges, (e) => e.kind);
  return (
    <section>
      <h2>{graph.repo.owner}/{graph.repo.name} <small>{graph.repo.commit.slice(0, 7)}{cached && ', from cache'}</small></h2>
      <table>
        <thead><tr><th>Language</th><th>Files</th><th>Lines</th></tr></thead>
        <tbody>
          {graph.languages.map((l) => (
            <tr key={l.id}><td><i style={{ background: l.color }} />{l.label}</td><td>{l.files.toLocaleString()}</td><td>{l.loc.toLocaleString()}</td></tr>
          ))}
        </tbody>
      </table>
      <ul>
        <li>{files.length} buildings in {graph.nodes.length - files.length} districts</li>
        <li>{graph.edges.length} dependencies{kinds.size > 0 && `: ${[...kinds].map(([kind, edges]) => `${edges.length} ${kind}`).join(', ')}`}</li>
        <li>{files.reduce((n, f) => n + f.routes.length, 0)} routes, {files.reduce((n, f) => n + f.httpCalls.length, 0)} HTTP calls</li>
        <li>{graph.skipped.reduce((n, s) => n + s.files, 0)} files skipped, {graph.unresolved.length} imports unresolved</li>
      </ul>
      {graph.skipped.length > 0 && (
        <details><summary>Skipped</summary><ul>{graph.skipped.map((s) => <li key={s.path}><code>{s.path}</code> {s.reason}{s.files > 1 && ` (${s.files} files)`}</li>)}</ul></details>
      )}
      {graph.unresolved.length > 0 && (
        <details><summary>Unresolved imports</summary><ul>{graph.unresolved.map((u) => <li key={`${u.file}:${u.line}:${u.specifier}`}><code>{u.file}:{u.line}</code> {u.specifier} ({u.reason})</li>)}</ul></details>
      )}
      <a href={graphUrl(graphId)} target="_blank" rel="noreferrer">Open the graph JSON</a>
    </section>
  );
}
