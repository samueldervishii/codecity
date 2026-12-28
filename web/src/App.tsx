import { lazy, Suspense, useState } from 'react';
import { CityPanel } from './panel/CityPanel.tsx';
import { RepoForm } from './panel/RepoForm.tsx';
import { CityError } from './scene/CityError.tsx';
import { ErrorBoundary } from './scene/ErrorBoundary.tsx';
import { useCityPlan } from './state/cityPlan.ts';
import { prefersLessMotion } from './state/motion.ts';
import { useCity } from './state/useCity.ts';

// Three.js is large; the start page does not need it.
const CityView = lazy(() => import('./scene/CityView.tsx').then((module) => ({ default: module.CityView })));

export function App() {
  const { city, job, busy, error, submit } = useCity();
  const plan = useCityPlan(city?.graph);
  const [alive, setAlive] = useState(() => !prefersLessMotion());
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 700); // on a phone it would hide the city
  if (!city || !plan) {
    return (
      <main className="start">
        <h1>CodeVerse</h1>
        <p>Turn a public GitHub repository into a city you can fly through.</p>
        <RepoForm busy={busy} job={job} error={error} onSubmit={submit} autoFocus />
      </main>
    );
  }
  const key = city.graphId ?? city.graph.repo.name;
  return (
    <>
      <ErrorBoundary key={key} what="The city" fallback={(error) => <CityError error={error} />}>
        <Suspense fallback={null}><CityView key={key} graph={city.graph} plan={plan} alive={alive} panelOpen={panelOpen} /></Suspense>
      </ErrorBoundary>
      <CityPanel city={city} plan={plan} open={panelOpen} onToggle={() => setPanelOpen(!panelOpen)} alive={alive} onAlive={setAlive}>
        {/* A new form for each city, so that it always describes the one on screen. */}
        <RepoForm key={key} busy={busy} job={job} error={error} onSubmit={submit} url={city.graph.repo.url} includeTests={city.graph.options.includeTests} />
      </CityPanel>
    </>
  );
}
