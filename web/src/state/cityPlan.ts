import type { CityGraph } from '@codeverse/shared';
import { useMemo } from 'react';
import { planStreets } from '../city/lanes.ts';
import { layoutCity } from '../city/layout.ts';
import { countImporters, populate } from '../city/people.ts';
import { buildRoads } from '../city/roads.ts';
import { indexBuildings, planImports } from '../city/traffic.ts';

export type CityPlan = ReturnType<typeof planCity>;

/** Everything that follows from the graph alone: buildings, streets, who drives where, who walks where. */
export function planCity(graph: CityGraph) {
  const layout = layoutCity(graph);
  const network = buildRoads(layout);
  const buildings = indexBuildings(layout);
  const { trips, journeys, loads, total } = planImports(graph.edges, buildings, network);
  return {
    layout, network, buildings, trips, loads,
    streets: planStreets(network, journeys.map((journey) => journey.route)),
    importsShown: trips.length, importsTotal: total,
    ...populate(layout, countImporters(layout, graph.edges)),
  };
}

export const useCityPlan = (graph: CityGraph | undefined): CityPlan | null => useMemo(() => (graph ? planCity(graph) : null), [graph]);
