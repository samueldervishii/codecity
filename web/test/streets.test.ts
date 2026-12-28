import type { CityGraph, Edge } from '@codeverse/shared';
import { expect, test } from 'vitest';
import { MAX_CARS, Traffic } from '../src/city/driving.ts';
import { planStreets } from '../src/city/lanes.ts';
import { hash, layoutCity } from '../src/city/layout.ts';
import { countUsers, MAX_CROWD, PAVEMENT, populate } from '../src/city/people.ts';
import { buildRoads, SIDEWALK, STREET_HALF } from '../src/city/roads.ts';
import { lanePath, shortestRoutes } from '../src/city/routes.ts';
import { syntheticGraph } from '../src/city/synthetic.ts';
import { focusOn, indexBuildings, MAX_WITH_CARS, planJourneys, planUses, roadLoads, sampleUses } from '../src/city/traffic.ts';
import { roadProblems } from './roadProblems.ts';

const planTrips = (...args: Parameters<typeof planJourneys>) =>
  planJourneys(...args).map((journey) => ({ ...journey, path: lanePath(args[2], journey.route) }));
const big = syntheticGraph();
const bigCity = layoutCity(big);
const bigRoads = buildRoads(bigCity);
const small = syntheticGraph(70);
const smallCity = layoutCity(small);
const smallRoads = buildRoads(smallCity);

const importOnly = (graph: CityGraph) => new Set(graph.edges.filter((e) => e.kind === 'imports').map((e) => `${e.source}>${e.target}`));

test('every building is reachable, and roads touch no building or foreign platform', () => {
  for (const [city, roads] of [[bigCity, bigRoads], [smallCity, smallRoads]] as const) expect(roadProblems(city, roads)).toEqual([]);
  for (const size of [1, 2, 3, 9, 30]) {
    const city = layoutCity(syntheticGraph(size));
    expect(roadProblems(city, buildRoads(city)), `size ${size}`).toEqual([]);
  }
  expect(buildRoads(layoutCity({ nodes: [{ kind: 'folder', id: '.', name: 'x', parent: null }] })).doors).toEqual([]);
});

test('there are streets, avenues and ramps, and ramps are not steep', () => {
  const kinds = Map.groupBy(bigRoads.roads, (r) => r.kind);
  expect([...kinds.keys()].sort()).toEqual(['avenue', 'ramp', 'street']);
  for (const ramp of kinds.get('ramp')!) {
    const rise = Math.abs(bigRoads.nodes[ramp.a]!.y - bigRoads.nodes[ramp.b]!.y);
    expect(rise / ramp.length).toBeLessThan(0.45);
  }
});

test('the same graph gives the same streets, trips and traffic', () => {
  const run = () => {
    const graph = syntheticGraph(400);
    const city = layoutCity(graph);
    const roads = buildRoads(city);
    const trips = planTrips(sampleUses(graph.edges).shown, indexBuildings(city), roads);
    const traffic = new Traffic(trips, planStreets(roads, trips.map((t) => t.route)));
    for (let i = 0; i < 100; i++) traffic.step(1 / 60);
    return hash(JSON.stringify([roads, [...traffic.progress]]));
  };
  expect(run()).toBe(run());
});

test('routes are the shortest possible', () => {
  const { nodes, roads } = smallRoads;
  // Floyd-Warshall as an independent check.
  const best = nodes.map((_, i) => nodes.map((_, j) => (i === j ? 0 : Infinity)));
  for (const r of roads) best[r.a]![r.b] = best[r.b]![r.a] = Math.min(best[r.a]![r.b]!, r.length);
  for (let k = 0; k < nodes.length; k++) for (let i = 0; i < nodes.length; i++) {
    const [row, through, first] = [best[i]!, best[k]!, best[i]![k]!];
    if (first !== Infinity) for (let j = 0; j < nodes.length; j++) if (first + through[j]! < row[j]!) row[j] = first + through[j]!;
  }
  const doors = smallRoads.doors.map((d) => d.node);
  for (const from of doors.slice(0, 20)) {
    shortestRoutes(smallRoads, from, doors).forEach((route, i) => {
      expect(route!.length).toBeCloseTo(best[from]![doors[i]!]!, 6);
      expect([route!.nodes[0], route!.nodes.at(-1)]).toEqual([from, doors[i]]);
      expect(route!.roads.reduce((sum, r) => sum + roads[r]!.length, 0)).toBeCloseTo(route!.length, 6);
    });
  }
});

test('every car drives a real import, from the importing file to the imported one', () => {
  const real = importOnly(big);
  const { shown, total } = sampleUses(big.edges);
  expect([shown.length, total]).toEqual([MAX_WITH_CARS, real.size]);
  const traffic = new Traffic(planTrips(shown, indexBuildings(bigCity), bigRoads), planStreets(bigRoads, []));
  expect(new Set(traffic.trip).size).toBe(MAX_WITH_CARS);
  expect(traffic.count).toBeLessThanOrEqual(MAX_CARS);
  for (let car = 0; car < traffic.count; car++) {
    const { edge, source, target, route } = traffic.trips[traffic.trip[car]!]!;
    expect(real.has(`${edge.source}>${edge.target}`)).toBe(true);
    expect([bigCity.buildings[source]!.id, bigCity.buildings[target]!.id]).toEqual([edge.source, edge.target]);
    expect([route.nodes[0], route.nodes.at(-1)]).toEqual([bigRoads.doors[source]!.node, bigRoads.doors[target]!.node]);
  }
});

test('two files get one car, however many ways one uses the other', () => {
  const edge = (kind: Edge['kind'], target: string): Edge => ({ kind, source: 'a', target, status: 'CONFIRMED', occurrences: [] });
  const { shown, total } = sampleUses([edge('extends', 'b'), edge('imports', 'b'), edge('uses', 'c'), edge('implements', 'c')]);
  expect([total, ...shown.map((e) => `${e.kind} ${e.target}`)]).toEqual([2, 'imports b', 'uses c']);
});

test('other edge kinds and files outside the city get no cars', () => {
  const edge = (kind: Edge['kind'], target: string): Edge => ({ kind, source: small.edges[0]!.source, target, status: 'CONFIRMED', occurrences: [] });
  expect(sampleUses([edge('http', 'x'), edge('references', 'x')]).shown).toEqual([]);
  expect(planTrips([edge('imports', 'not/here.ts')], indexBuildings(smallCity), smallRoads)).toEqual([]);
});

test('cars stay on the asphalt, in the right-hand lane, and do not jump', () => {
  const traffic = new Traffic(planTrips(sampleUses(big.edges, 300).shown, indexBuildings(bigCity), bigRoads), planStreets(bigRoads, []), 300);
  const now = new Float32Array(7);
  const before = new Float32Array(traffic.count * 7);
  let [right, wrong] = [0, 0];
  for (let i = 0; i < traffic.count; i++) traffic.locate(i, before, i * 7);
  for (let step = 0; step < 240; step++) {
    const old = traffic.progress.slice();
    traffic.step(1 / 30);
    for (let car = 0; car < traffic.count; car++) {
      traffic.locate(car, now);
      const [x, y, z, dx, , dz] = now as unknown as number[];
      const at = car * 7;
      if (traffic.progress[car]! >= old[car]! && now[6]! > 0 && before[at + 6]! > 0) expect(Math.hypot(x! - before[at]!, y! - before[at + 1]!, z! - before[at + 2]!)).toBeLessThan(0.5);
      before.set(now, at);
      if (step % 24 || now[6] === 0) continue;
      // Distance to the center line of the nearest road of this route, positive on the right.
      const { route } = traffic.trips[traffic.trip[car]!]!;
      let nearest = { off: Infinity, side: 0, half: 0, straight: false };
      route.roads.forEach((index, i) => {
        const [a, b] = [bigRoads.nodes[route.nodes[i]!]!, bigRoads.nodes[route.nodes[i + 1]!]!];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const [ux, uz] = [(b.x - a.x) / length, (b.z - a.z) / length];
        const along = (x! - a.x) * ux + (z! - a.z) * uz;
        const side = -(x! - a.x) * uz + (z! - a.z) * ux;
        const off = Math.hypot(side, Math.max(0, -along, along - length));
        const straight = ux * dx! + uz * dz! > 0.98 && along > 2 && along < length - 2;
        if (off < nearest.off - 1e-6) nearest = { off, side, half: bigRoads.roads[index]!.half, straight };
      });
      expect(nearest.off).toBeLessThan(nearest.half + 0.02);
      if (nearest.straight) (nearest.side > 0.3 && nearest.side < nearest.half - 0.2 ? right++ : wrong++);
    }
  }
  expect(right).toBeGreaterThan(500);
  expect(wrong).toBe(0);
});

test('focusing a building finds exactly its dependencies', () => {
  const buildings = indexBuildings(smallCity);
  const extra: Edge[] = [{ ...small.edges[0]!, kind: 'extends', status: 'INFERRED' }];
  const graph = { edges: [...small.edges, ...extra] };
  smallCity.buildings.forEach((b, index) => {
    const focus = focusOn(index, graph, buildings, smallCity, smallRoads);
    const ends = (list: typeof focus.incoming, end: 'source' | 'target') => list.map((t) => t.edge[end]).sort();
    expect(ends(focus.incoming, 'source')).toEqual(small.edges.filter((e) => e.target === b.id).map((e) => e.source).sort());
    expect(ends(focus.outgoing, 'target')).toEqual(small.edges.filter((e) => e.source === b.id).map((e) => e.target).sort());
    for (const t of focus.incoming) expect(t.route.nodes.at(-1)).toBe(smallRoads.doors[index]!.node);
    for (const t of focus.outgoing) expect(t.route.nodes[0]).toBe(smallRoads.doors[index]!.node);
  });
});

test('busy roads count every import, even those without a car', () => {
  const buildings = indexBuildings(smallCity);
  const { trips, loads, total } = planUses(small.edges, buildings, smallRoads);
  const imports = small.edges.filter((e) => e.kind === 'imports');
  expect([total, trips.length]).toEqual([imports.length, imports.length]);
  expect([...loads]).toEqual([...roadLoads(planTrips(imports, buildings, smallRoads), smallRoads)]);
  // In a huge city the counts are scaled up from the sample.
  const huge = planUses(big.edges, indexBuildings(bigCity), bigRoads);
  const [sum, sampled] = [huge.loads, roadLoads(huge.trips, bigRoads)].map((l) => l.reduce((a, b) => a + b, 0));
  expect(huge.trips.length).toBe(MAX_WITH_CARS);
  expect(sum! / sampled!).toBeCloseTo(huge.total / MAX_WITH_CARS, 0);
});

test('road loads count the trips over each road', () => {
  const trips = planTrips(small.edges, indexBuildings(smallCity), smallRoads);
  const loads = roadLoads(trips, smallRoads);
  expect(loads.reduce((a, b) => a + b, 0)).toBe(trips.reduce((sum, t) => sum + t.route.roads.length, 0));
});

test('crowds match the number of importing files, capped, and stay on the pavement', () => {
  const users = countUsers(bigCity, big.edges);
  bigCity.buildings.slice(0, 50).forEach((b, i) => expect(users[i]).toBe(big.edges.filter((e) => e.target === b.id).length));
  const { people, perBuilding } = populate(bigCity, users, 1e9);
  expect(perBuilding).toBe(MAX_CROWD);
  const crowd = new Uint32Array(users.length);
  for (const p of people) {
    crowd[p.building]!++;
    const b = bigCity.buildings[p.building]!;
    for (const away of [p.halfX - b.width / 2, p.halfZ - b.depth / 2]) {
      expect(away).toBeGreaterThan(0.15);
      expect(away).toBeLessThan(PAVEMENT - 0.1);
    }
  }
  expect([...crowd]).toEqual([...users].map((n) => Math.min(n, MAX_CROWD)));
  const capped = populate(bigCity, users, 2000);
  expect(capped.people.length).toBeLessThanOrEqual(2000);
  expect(capped.perBuilding).toBeLessThan(MAX_CROWD);
});

test('sidewalks fit between road and wall', () => {
  expect(STREET_HALF + Math.max(SIDEWALK, PAVEMENT)).toBeLessThanOrEqual(1.6);
});

