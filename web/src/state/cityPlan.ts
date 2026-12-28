import type { CityGraph } from '@codeverse/shared';
import { useMemo } from 'react';
import { layoutCity } from '../city/layout.ts';
import { countImporters, populate } from '../city/people.ts';
import { buildRoads } from '../city/roads.ts';
import { indexBuildings, planTrips, roadLoads, sampleImports } from '../city/traffic.ts';

export type CityPlan = ReturnType<typeof planCity>;

/** Everything that follows from the graph alone: buildings, streets, who drives where, who walks where. */
export function planCity(graph: CityGraph) {
  const layout = layoutCity(graph);
  const network = buildRoads(layout);
  const buildings = indexBuildings(layout);
  const imports = sampleImports(graph.edges);
  const trips = planTrips(imports.shown, buildings, network);
  return {
    layout, network, buildings, trips,
    loads: roadLoads(trips, network),
    importsShown: trips.length, importsTotal: imports.total,
    ...populate(layout, countImporters(layout, graph.edges)),
  };
}

export const useCityPlan = (graph: CityGraph | undefined): CityPlan | null => useMemo(() => (graph ? planCity(graph) : null), [graph]);
