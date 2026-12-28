import { lazy, Suspense } from 'react';
import { CityPanel } from './panel/CityPanel.tsx';
import { RepoForm } from './panel/RepoForm.tsx';
import { useCity } from './state/useCity.ts';

// Three.js is large; the start page does not need it.
const CityView = lazy(() => import('./scene/CityView.tsx').then((module) => ({ default: module.CityView })));

export function App() {
  const { city, job, busy, error, submit } = useCity();
  if (!city) {
    return (
      <main className="start">
        <h1>CodeVerse</h1>
        <p>Turn a public GitHub repository into a city you can fly through.</p>
        <RepoForm busy={busy} job={job} error={error} onSubmit={submit} autoFocus />
      </main>
    );
  }
  return (
    <>
      <Suspense fallback={null}><CityView key={city.graphId ?? city.graph.repo.name} graph={city.graph} /></Suspense>
      <CityPanel city={city}><RepoForm busy={busy} job={job} error={error} onSubmit={submit} /></CityPanel>
    </>
  );
}
