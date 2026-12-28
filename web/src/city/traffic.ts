import type { CityGraph, Edge, EdgeStatus } from '@codeverse/shared';
import { type CityLayout, hash } from './layout.ts';
import type { RoadNetwork } from './roads.ts';
import { type LanePath, lanePath, reversed, type Route, shortestRoutes } from './routes.ts';

/** Imports that get cars in a big repo. */
export const MAX_IMPORTS = 600;
/** Searches times street corners. More than this takes seconds. */
const MAX_SEARCH = 4e6;

/** One dependency and the roads it takes through the city. */
export interface Journey {
  edge: Edge;
  /** Building indices. */
  source: number; target: number;
  route: Route;
}

/** A journey with the exact line to drive. */
export interface Trip extends Journey { path: LanePath }

/** The import edges that get cars: all of them, or an even sample of a big repo. */
export function sampleImports(edges: readonly Edge[], limit = MAX_IMPORTS): { shown: Edge[]; total: number } {
  const imports = edges.filter((edge) => edge.kind === 'imports');
  if (imports.length <= limit) return { shown: imports, total: imports.length };
  // Hashing the ends picks edges from all over the repo, and always the same ones.
  const shown = imports.map((edge) => ({ edge, order: hash(`${edge.source}\0${edge.target}`) }))
    .sort((a, b) => a.order - b.order || (a.edge.source < b.edge.source ? -1 : 1))
    .slice(0, limit).map(({ edge }) => edge);
  return { shown, total: imports.length };
}

export const indexBuildings = (layout: CityLayout): Map<string, number> => new Map(layout.buildings.map((b, i) => [b.id, i]));

/** Finds the way for each edge, from the importing file's door to the imported file's door. */
export function planJourneys(edges: readonly Edge[], buildings: ReadonlyMap<string, number>, network: RoadNetwork): Journey[] {
  const bySource = new Map<number, { edge: Edge; target: number }[]>();
  for (const edge of edges) {
    const [source, target] = [buildings.get(edge.source), buildings.get(edge.target)];
    if (source === undefined || target === undefined) continue;
    const group = bySource.get(source) ?? [];
    group.push({ edge, target });
    bySource.set(source, group);
  }
  return [...bySource].flatMap(([source, group]) => {
    const routes = shortestRoutes(network, network.doors[source]!.node, group.map(({ target }) => network.doors[target]!.node));
    return group.flatMap(({ edge, target }, i) => (routes[i]?.roads.length ? [{ edge, source, target, route: routes[i] }] : []));
  });
}

export const planTrips = (edges: readonly Edge[], buildings: ReadonlyMap<string, number>, network: RoadNetwork): Trip[] =>
  planJourneys(edges, buildings, network).map((journey) => withPath(journey, network));

const withPath = (journey: Journey, network: RoadNetwork): Trip => ({ ...journey, path: lanePath(network, journey.route) });

const toTrip = (network: RoadNetwork, edge: Edge, source: number, target: number, route: Route | null): Trip[] =>
  route?.roads.length ? [withPath({ edge, source, target, route }, network)] : [];

/**
 * Trips for the imports that get cars, and how many imports use each road. The counts cover
 * every import. Only in huge cities are they scaled up from the ones with cars.
 */
export function planImports(edges: readonly Edge[], buildings: ReadonlyMap<string, number>, network: RoadNetwork) {
  const { shown, total } = sampleImports(edges);
  const imports = edges.filter((edge) => edge.kind === 'imports');
  const exact = new Set(imports.map((edge) => edge.source)).size * network.nodes.length <= MAX_SEARCH;
  const journeys = planJourneys(exact ? imports : shown, buildings, network);
  const chosen = new Set(shown);
  const loads = roadLoads(journeys, network);
  if (!exact) loads.forEach((load, i) => { loads[i] = Math.round((load * total) / shown.length); });
  return { trips: journeys.filter((j) => chosen.has(j.edge)).map((j) => withPath(j, network)), journeys, loads, total };
}

export interface Focus { incoming: Trip[]; outgoing: Trip[]; /** Buildings at the other ends. */ neighbors: Set<number> }

/** Every dependency of one building, whatever its kind. Two kinds between the same files count once. */
export function focusOn(selected: number, graph: Pick<CityGraph, 'edges'>, buildings: ReadonlyMap<string, number>, layout: CityLayout, network: RoadNetwork): Focus {
  const id = layout.buildings[selected]!.id;
  const merge = (ends: 'source' | 'target') => {
    const merged = new Map<string, Edge>();
    for (const edge of graph.edges) {
      if (edge[ends === 'source' ? 'target' : 'source'] !== id || !buildings.has(edge[ends])) continue;
      const known = merged.get(edge[ends]);
      const status: EdgeStatus = known?.status === 'CONFIRMED' ? 'CONFIRMED' : edge.status;
      merged.set(edge[ends], { ...(known ?? edge), status });
    }
    return [...merged.values()].map((edge) => ({ edge, other: buildings.get(edge[ends])! }));
  };
  const [into, out] = [merge('source'), merge('target')];
  // Roads go both ways, so one search from the selected building serves both directions.
  const routes = shortestRoutes(network, network.doors[selected]!.node, [...into, ...out].map(({ other }) => network.doors[other]!.node));
  return {
    incoming: into.flatMap(({ edge, other }, i) => toTrip(network, edge, other, selected, routes[i] ? reversed(routes[i]) : null)),
    outgoing: out.flatMap(({ edge, other }, i) => toTrip(network, edge, selected, other, routes[into.length + i]!)),
    neighbors: new Set([...into, ...out].map(({ other }) => other)),
  };
}

/** Number of trips over each road. */
export function roadLoads(trips: readonly Journey[], network: RoadNetwork): Uint32Array {
  const loads = new Uint32Array(network.roads.length);
  for (const trip of trips) for (const road of trip.route.roads) loads[road]!++;
  return loads;
}
