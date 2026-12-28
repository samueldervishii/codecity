import type { CityGraph } from '@codeverse/shared';
import { type ReactNode, useMemo, useState } from 'react';
import { INCOMING, OUTGOING } from '../scene/theme.ts';
import { detailsOf, type FileLink, githubUrl } from './fileDetails.ts';

interface Props {
  graph: CityGraph; id: string;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** null when there is nothing to go back to. */
  onBack: (() => void) | null;
}

/** The panel on the right: what is inside the selected file, and what it is connected to. */
export function FileDetails({ graph, id, onOpen, onClose, onBack }: Props) {
  const { file, imports, usedBy } = useMemo(() => detailsOf(graph, id), [graph, id]);
  const functions = useMemo(() => [...file.functions].sort((a, b) => b.complexity - a.complexity || a.line - b.line), [file]);
  const language = graph.languages.find((l) => l.id === file.language);
  const link = (line?: number) => githubUrl(graph.repo, file.id, line);
  return (
    <section className="details" data-covers-city aria-label={`Details of ${file.name}`}>
      <header>
        <div className="tools">
          {onBack ? <button onClick={onBack}>Back</button> : <span hidden />}
          {link() && <a href={link()!} target="_blank" rel="noreferrer">GitHub</a>}
          <button onClick={onClose}>Close</button>
        </div>
        <h2>{file.name}</h2>
        <p className="path">{file.id}</p>
        <p className="facts">
          <span><i style={{ background: language?.color }} />{language?.label ?? file.language}</span>
          <span>{measured(file.metrics.loc)} lines</span>
          <span>Complexity {measured(file.metrics.complexity)}</span>
        </p>
        {file.warning && <p className="warning">{file.warning[0]!.toUpperCase() + file.warning.slice(1)}</p>}
      </header>
      <div className="scroll">
        <Links title="Imports" color={OUTGOING} links={imports} lineUrl={(l) => link(l.line)} onOpen={onOpen} />
        <Links title="Used by" color={INCOMING} links={usedBy} lineUrl={(l) => githubUrl(graph.repo, l.id, l.line)} onOpen={onOpen} />
        <Section title="Functions" items={functions} note="most complex first">
          {(f, i) => <li key={i}><Code url={link(f.line)}>{f.name}</Code><span className="value">{f.complexity}</span></li>}
        </Section>
        <Section title="Classes" items={file.classes}>
          {(c, i) => <li key={i}><Code url={link(c.line)}>{c.name}</Code><span className="value">{c.kind}</span></li>}
        </Section>
        <Section title="Routes" items={file.routes}>
          {(r, i) => <li key={i}><Code url={link(r.line)}>{r.method} {r.path}</Code></li>}
        </Section>
        <Section title="HTTP calls" items={file.httpCalls}>
          {(c, i) => <li key={i}><Code url={link(c.line)}>{c.method ?? 'Any method'} {c.url}</Code></li>}
        </Section>
        {file.externals.length > 0 && <><h3>External libraries <span>{file.externals.length}</span></h3><p className="libraries">{file.externals.join(', ')}</p></>}
      </div>
    </section>
  );
}

const measured = (value: number | null): string => value?.toLocaleString() ?? 'not measured';

function Links({ title, color, links, lineUrl, onOpen }: {
  title: string; color: string; links: FileLink[]; lineUrl: (link: FileLink) => string | null; onOpen: (id: string) => void;
}) {
  if (links.length === 0) return <><h3><i style={{ background: color }} />{title}</h3><p className="none">Nothing in this city</p></>;
  return (
    <Section title={title} color={color} items={links}>
      {(l) => {
        const url = lineUrl(l);
        const kinds = l.kinds.filter((kind) => kind !== 'imports');
        return (
          <li key={l.id}>
            <button onClick={() => onOpen(l.id)}>
              {l.name}
              {l.folder && <small>{l.folder}</small>}
              {kinds.length > 0 && <small>{kinds.join(', ')}</small>}
              {l.inferred && <small className="inferred">Inferred{l.inferred.length > 0 && `: ${l.inferred.join(', ')}`}</small>}
            </button>
            {url && <a className="value" href={url} target="_blank" rel="noreferrer">line {l.line}</a>}
          </li>
        );
      }}
    </Section>
  );
}

const SHORT = 12;

/** A titled list. Long ones start with the first few. Empty ones are left out. */
function Section<T>({ title, color, note, items, children }: {
  title: string; color?: string; note?: string; items: readonly T[]; children: (item: T, index: number) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all || items.length <= SHORT + 3 ? items : items.slice(0, SHORT);
  return (
    <>
      <h3>{color && <i style={{ background: color }} />}{title} <span>{items.length.toLocaleString()}{note && `, ${note}`}</span></h3>
      <ul>{shown.map(children)}</ul>
      {shown.length < items.length && <button className="more" onClick={() => setAll(true)}>Show all {items.length.toLocaleString()}</button>}
    </>
  );
}

const Code = ({ url, children }: { url: string | null; children: ReactNode }) =>
  url ? <a href={url} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
