import type { ReactNode } from 'react';
import { MAX_CROWD } from '../city/people.ts';
import { graphUrl } from '../state/api.ts';
import type { CityPlan } from '../state/cityPlan.ts';
import type { City } from '../state/useCity.ts';

interface Props {
  city: City; plan: CityPlan; open: boolean; onToggle: () => void;
  /** Whether cars and people are shown. */
  alive: boolean; onAlive: (alive: boolean) => void;
  children: ReactNode;
}

/** Small collapsible overlay: what this city is, its languages, and the form for another one. */
export function CityPanel({ city, plan, open, onToggle, alive, onAlive, children }: Props) {
  const { graph, graphId, cached } = city;
  const files = graph.nodes.filter((n) => n.kind === 'file');
  const total = files.length || 1;
  const inferred = graph.edges.filter((e) => e.status === 'INFERRED').length;
  const skipped = graph.skipped.reduce((n, s) => n + s.files, 0);
  return (
    <aside className="panel" data-covers-city>
      <button className="heading" aria-expanded={open} onClick={onToggle}>
        <strong>{graph.repo.owner}/{graph.repo.name}</strong>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d={open ? 'M2 8l4-4 4 4' : 'M2 4l4 4 4-4'} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
      </button>
      <div className="bar" aria-hidden="true">
        {graph.languages.map((l) => <i key={l.id} style={{ background: l.color, flexGrow: l.files / total }} />)}
      </div>
      <div className="body" hidden={!open}>
        <table>
          <thead><tr><th>Language</th><th>Files</th><th>Lines</th></tr></thead>
          <tbody>
            {graph.languages.map((l) => (
              <tr key={l.id}><td><i style={{ background: l.color }} />{l.label}</td><td>{l.files.toLocaleString()}</td><td>{l.loc.toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
        <p>
          {files.length.toLocaleString()} files, {graph.edges.length.toLocaleString()} dependencies{inferred > 0 && ` (${inferred.toLocaleString()} inferred)`}
          {graphId && <><br />Commit {graph.repo.commit.slice(0, 7)}{cached && ', from cache'}. <a href={graphUrl(graphId)} target="_blank" rel="noreferrer">Graph JSON</a></>}
        </p>
        {!graphId && <p>A demo to try the city at full size. Its files and imports are made up.</p>}
        <label className="toggle"><input type="checkbox" checked={alive} onChange={(event) => onAlive(event.target.checked)} /> Traffic and people</label>
        {alive && (
          <p>
            {plan.importsShown < plan.importsTotal
              ? `Cars show a sample: ${plan.importsShown.toLocaleString()} of ${plan.importsTotal.toLocaleString()} imports. Click a building to see all of its own.`
              : 'Each car drives from a file to one it imports.'}
            {plan.perBuilding < MAX_CROWD && ` Crowds are limited to ${plan.perBuilding} per building.`}
          </p>
        )}
        {skipped > 0 && (
          <details><summary>{skipped.toLocaleString()} files skipped</summary><ul>{graph.skipped.map((s) => <li key={s.path}><code>{s.path}</code> {s.reason}{s.files > 1 && ` (${s.files} files)`}</li>)}</ul></details>
        )}
        {graph.unresolved.length > 0 && (
          <details><summary>{graph.unresolved.length.toLocaleString()} imports unresolved</summary><ul>{graph.unresolved.map((u) => <li key={`${u.file}:${u.line}:${u.specifier}`}><code>{u.file}:{u.line}</code> {u.specifier} ({u.reason})</li>)}</ul></details>
        )}
        {children}
      </div>
    </aside>
  );
}
