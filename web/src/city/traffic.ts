import type { CityGraph, Edge, EdgeKind, EdgeStatus } from '@codeverse/shared';
import { type CityLayout, hash } from './layout.ts';
import type { RoadNetwork } from './roads.ts';
import { type LanePath, lanePath, reversed, type Route, shortestRoutes } from './routes.ts';

/** Dependencies that get cars in a big repo. */
export const MAX_WITH_CARS = 600;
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

/** Kinds that mean one file needs the code of the other. The rest get a route when selected, but no cars. */
export const isUse = (kind: EdgeKind): boolean => kind === 'imports' || kind === 'uses' || kind === 'extends' || kind === 'implements';

/** One edge for each pair of files where the first uses the second, whether it imports it or not. */
export function usesOf(edges: readonly Edge[]): Edge[] {
  const pairs = new Map<string, Edge>();
  for (const edge of edges) {
    if (!isUse(edge.kind)) continue;
    const key = `${edge.source}\0${edge.target}`;
    const known = pairs.get(key);
    if (!known || (edge.kind === 'imports' && known.kind !== 'imports')) pairs.set(key, edge);
  }
  return [...pairs.values()];
}

/** The dependencies that get cars: all of them, or an even sample of a big repo. */
export function sampleUses(edges: readonly Edge[], limit = MAX_WITH_CARS): { shown: Edge[]; total: number } {
  const uses = usesOf(edges);
  if (uses.length <= limit) return { shown: uses, total: uses.length };
  // Hashing the ends picks edges from all over the repo, and always the same ones.
  const shown = uses.map((edge) => ({ edge, order: hash(`${edge.source}\0${edge.target}`) }))
    .sort((a, b) => a.order - b.order || (a.edge.source < b.edge.source ? -1 : 1))
    .slice(0, limit).map(({ edge }) => edge);
  return { shown, total: uses.length };
}

export const indexBuildings = (layout: CityLayout): Map<string, number> => new Map(layout.buildings.map((b, i) => [b.id, i]));

/** Finds the way for each edge, from the door of the file that needs something to the door of the file that has it. */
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
 * Trips for the dependencies that get cars, and how many dependencies use each road. The counts
 * cover all of them. Only in huge cities are they scaled up from the ones with cars.
 */
export function planUses(edges: readonly Edge[], buildings: ReadonlyMap<string, number>, network: RoadNetwork) {
  const { shown, total } = sampleUses(edges);
  const uses = usesOf(edges);
  const exact = new Set(uses.map((edge) => edge.source)).size * network.nodes.length <= MAX_SEARCH;
  const journeys = planJourneys(exact ? uses : shown, buildings, network);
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
      merged.set(edge[ends], { ...(known && isUse(known.kind) ? known : edge), status });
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
