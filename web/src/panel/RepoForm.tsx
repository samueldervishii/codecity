import type { AnalyzeRequest, JobPhase, JobState } from '@codeverse/shared';
import { type FormEvent, useState } from 'react';

interface Props { busy: boolean; job: JobState | null; error: string | null; onSubmit: (input: AnalyzeRequest) => void; autoFocus?: boolean }

const PHASES: Record<JobPhase, string> = {
  queued: 'Queued', resolving: 'Looking up the latest commit', cloning: 'Cloning',
  scanning: 'Choosing files', parsing: 'Reading code', linking: 'Connecting files', done: 'Done', failed: 'Failed',
};

/** URL box, progress and errors. Used on the start page and in the city's panel. */
export function RepoForm({ busy, job, error, onSubmit, autoFocus }: Props) {
  const [url, setUrl] = useState('');
  const [includeTests, setIncludeTests] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({ url, includeTests });
  };
  const counted = job !== null && job.total > 0;
  return (
    <>
      <form onSubmit={submit}>
        <input
          aria-label="GitHub repository URL" placeholder="https://github.com/owner/repo" value={url}
          onChange={(event) => setUrl(event.target.value)} spellCheck={false} autoFocus={autoFocus}
        />
        <button disabled={busy || !url.trim()}>{busy ? 'Working…' : 'Build city'}</button>
        <label><input type="checkbox" checked={includeTests} onChange={(event) => setIncludeTests(event.target.checked)} /> Include tests</label>
      </form>
      {busy && (
        <div className="progress" role="status">
          <progress max={counted ? job.total : undefined} value={counted ? job.done : undefined} />
          <span>{job ? PHASES[job.phase] : 'Loading'}{counted && (job.phase === 'cloning' ? ` ${job.done}%` : ` ${job.done} / ${job.total}`)}</span>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
