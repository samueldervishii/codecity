import type { CityGraph, Edge, EdgeStatus } from '@codeverse/shared';
import { type CityLayout, hash } from './layout.ts';
import type { RoadNetwork } from './roads.ts';
import { type LanePath, lanePath, reversed, type Route, shortestRoutes } from './routes.ts';

/** Imports that get cars in a big repo, and cars in total. */
export const MAX_IMPORTS = 600;
export const MAX_CARS = 1800;
/** Long routes get another car after this distance. */
const CAR_SPACING = 60;
const SPEED = 6.5;
/** Bumper to bumper, measured between centers. */
export const MIN_GAP = 1.5;

/** One dependency and the way it takes through the city. */
export interface Trip {
  edge: Edge;
  /** Building indices. */
  source: number; target: number;
  route: Route;
  path: LanePath;
}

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
export function planTrips(edges: readonly Edge[], buildings: ReadonlyMap<string, number>, network: RoadNetwork): Trip[] {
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
    return group.flatMap(({ edge, target }, i) => toTrip(network, edge, source, target, routes[i]!));
  });
}

const toTrip = (network: RoadNetwork, edge: Edge, source: number, target: number, route: Route | null): Trip[] =>
  route && route.roads.length ? [{ edge, source, target, route, path: lanePath(network, route) }] : [];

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
export function roadLoads(trips: readonly Trip[], network: RoadNetwork): Uint32Array {
  const loads = new Uint32Array(network.roads.length);
  for (const trip of trips) for (const road of trip.route.roads) loads[road]!++;
  return loads;
}

/** Cars on their way. Pure simulation: the same steps always give the same positions. */
export class Traffic {
  readonly trips: readonly Trip[];
  readonly count: number;
  /** Trip of each car. */
  readonly trip: Int32Array;
  /** Distance driven on the current trip. */
  readonly progress: Float32Array;
  readonly #speed: Float32Array;
  readonly #cruise: Float32Array;
  readonly #leg: Int32Array;
  /** Cars on each directed road, as linked lists. */
  readonly #first = new Map<number, number>();
  readonly #next: Int32Array;

  constructor(trips: readonly Trip[], limit = MAX_CARS) {
    this.trips = trips;
    const cars: { trip: number; progress: number }[] = [];
    for (let i = 0; i < Math.min(trips.length, limit); i++) cars.push({ trip: i, progress: 0 });
    for (let round = 1, added = true; added && cars.length < limit; round++) {
      added = false;
      for (let i = 0; i < trips.length && cars.length < limit; i++) {
        if (trips[i]!.path.length < round * CAR_SPACING) continue;
        cars.push({ trip: i, progress: 0 });
        added = true;
      }
    }
    const perTrip = new Map<number, number>();
    for (const car of cars) perTrip.set(car.trip, (perTrip.get(car.trip) ?? 0) + 1);
    const placed = new Map<number, number>();
    for (const car of cars) {
      const { path, edge } = trips[car.trip]!;
      const nth = placed.get(car.trip) ?? 0;
      placed.set(car.trip, nth + 1);
      const offset = (hash(`${edge.source}>${edge.target}`) % 1000) / 1000;
      car.progress = (((nth + offset) / perTrip.get(car.trip)!) % 1) * path.length;
    }
    this.count = cars.length;
    this.trip = Int32Array.from(cars, (c) => c.trip);
    this.progress = Float32Array.from(cars, (c) => c.progress);
    this.#cruise = Float32Array.from(cars, (_, i) => SPEED * (0.85 + 0.3 * ((hash(`car${i}`) % 1000) / 1000)));
    this.#speed = this.#cruise.slice();
    this.#leg = new Int32Array(this.count);
    this.#next = new Int32Array(this.count);
    for (let i = 0; i < this.count; i++) this.#leg[i] = this.#legAt(i, 0);
  }

  /** Moves all cars. They slow down behind the car ahead, and start over when they arrive. */
  step(delta: number): void {
    this.#first.clear();
    for (let i = 0; i < this.count; i++) {
      const road = this.#path(i).legs[this.#leg[i]!]!;
      this.#next[i] = this.#first.get(road) ?? -1;
      this.#first.set(road, i);
    }
    for (let i = 0; i < this.count; i++) {
      const gap = this.#gapAhead(i);
      // Never quite stop, or cars around a block could wait for each other forever.
      const wanted = this.#cruise[i]! * Math.min(1, Math.max(0.06, (gap - MIN_GAP) / 1.5));
      this.#speed[i]! += (wanted - this.#speed[i]!) * Math.min(1, delta * (wanted < this.#speed[i]! ? 9 : 2.5));
    }
    for (let i = 0; i < this.count; i++) {
      this.progress[i]! += this.#speed[i]! * delta;
      if (this.progress[i]! >= this.#path(i).length) {
        this.progress[i] = 0;
        this.#leg[i] = 0;
      } else this.#leg[i] = this.#legAt(i, this.#leg[i]!);
    }
  }

  /** Distance to the next car on this road, or on the one after it. */
  #gapAhead(car: number): number {
    const path = this.#path(car);
    const leg = this.#leg[car]!;
    const left = path.legEnds[leg]! - this.progress[car]!;
    let gap = Infinity;
    for (let other = this.#first.get(path.legs[leg]!) ?? -1; other !== -1; other = this.#next[other]!) {
      if (other === car) continue;
      // Measured back from the end of the road, because cars may have joined it at different places.
      const ahead = left - (this.#path(other).legEnds[this.#leg[other]!]! - this.progress[other]!);
      if (ahead > 1e-3 || (Math.abs(ahead) <= 1e-3 && other < car)) gap = Math.min(gap, Math.max(ahead, 0));
    }
    if (gap === Infinity && left < 5 && leg + 1 < path.legs.length) {
      for (let other = this.#first.get(path.legs[leg + 1]!) ?? -1; other !== -1; other = this.#next[other]!) {
        const its = this.#path(other);
        const itsLeg = this.#leg[other]!;
        gap = Math.min(gap, left + this.progress[other]! - (itsLeg ? its.legEnds[itsLeg - 1]! : 0));
      }
    }
    return gap;
  }

  #path(car: number): LanePath { return this.trips[this.trip[car]!]!.path; }

  #legAt(car: number, from: number): number {
    const { legEnds } = this.#path(car);
    let leg = from;
    while (leg < legEnds.length - 1 && this.progress[car]! >= legEnds[leg]!) leg++;
    return leg;
  }

  /** Writes position and direction (x, y, z, dx, dy, dz) and how present the car is, 0 to 1, near its ends. */
  locate(car: number, out: Float32Array | number[], offset = 0): void {
    const { points, at, length } = this.#path(car);
    const progress = this.progress[car]!;
    let [low, high] = [0, at.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (at[middle]! <= progress) low = middle;
      else high = middle;
    }
    const [a, b] = [low * 3, high * 3];
    const span = at[high]! - at[low]! || 1;
    const t = (progress - at[low]!) / span;
    for (let i = 0; i < 3; i++) {
      out[offset + i] = points[a + i]! + (points[b + i]! - points[a + i]!) * t;
      out[offset + 3 + i] = (points[b + i]! - points[a + i]!) / span;
    }
    out[offset + 6] = Math.min(1, progress / 1.5, (length - progress) / 1.5);
  }
}
