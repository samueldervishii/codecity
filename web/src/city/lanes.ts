import type { RoadNetwork } from './roads.ts';
import { headingAt, type LanePath, lanePath, pointAt, type Route } from './routes.ts';

export const CAR_LENGTH = 1.14;
export const CAR_WIDTH = 0.52;
export const HALF_CAR = CAR_LENGTH / 2;
/** Closest that the centers of two cars in one lane may get. Leaves enough space in tight turns. */
export const SPACING = 1.8;
/** From the edge of the road being crossed to the line where cars wait. */
const SETBACK = 0.6;
/** The same at crossings with lights, which have room for a zebra crossing. */
const LIT_SETBACK = 1.35;
/** Crossings closer together than this act as one, because no car fits between them. */
const SHORTEST_LANE = SPACING + 0.4;

/** One direction of the road between two crossings. Cars in it form a queue. */
export interface Lane {
  /** The road driven, from the middle of one crossing to the middle of the next. */
  path: LanePath;
  /** Where the lane itself starts and ends on `path`; the rest belongs to the crossings. */
  start: number;
  end: number;
  from: Arm;
  to: Arm;
  /** Most cars allowed in it. */
  room: number;
  /** Stretches with a turn. */
  bends: { from: number; to: number }[];
}

/** A road leading into a crossing. */
export interface Arm {
  crossing: number;
  node: number;
  /** Direction away from the crossing. */
  dx: number; dz: number;
  /** Half width of this road, and of the one it meets. */
  half: number; meets: number;
  /** From the node to the line where cars wait. */
  line: number;
  ramp: boolean;
}

export interface Crossing {
  nodes: number[];
  arms: Arm[];
  /** Trips passing through, and how many of them arrive along x and along z. */
  load: number; loadX: number; loadZ: number;
  lit: boolean;
}

export interface StreetPlan {
  network: RoadNetwork;
  lanes: Lane[];
  crossings: Crossing[];
  /** Lane of each road, times 2, plus 1 when driven from b to a. -1 inside crossings. */
  laneOf: Int32Array;
}

/** Crossings with fewer trips than this never get lights. */
const BUSY = 5;
const MAX_LIT = 60;

/** Splits the streets into lanes and crossings, and gives lights to the busiest ones. `routes` decide what is busy. */
export function planStreets(network: RoadNetwork, routes: readonly Route[]): StreetPlan {
  const { nodes, roads, roadsAt } = network;
  const other = (road: number, node: number): number => (roads[road]!.a === node ? roads[road]!.b : roads[road]!.a);
  const isCrossing = nodes.map((_, i) => roadsAt[i]!.length > 2);
  /** Follows a road until the next crossing or dead end. */
  const follow = (node: number, first: number): Route => {
    const route: Route = { nodes: [node], roads: [], length: 0 };
    for (let at = node, road = first; ;) {
      route.roads.push(road);
      route.length += roads[road]!.length;
      at = other(road, at);
      route.nodes.push(at);
      if (isCrossing[at] || at === node || roadsAt[at]!.length < 2) return route;
      road = roadsAt[at]!.find((r) => r !== road) ?? road;
    }
  };
  // A ring of streets without any crossing: declare one, so that everything is made of lanes between crossings.
  const seen = new Uint8Array(nodes.length);
  nodes.forEach((_, i) => {
    if (seen[i]) return;
    const part = [i];
    seen[i] = 1;
    for (const node of part) for (const road of roadsAt[node]!) { const next = other(road, node); if (!seen[next]) { seen[next] = 1; part.push(next); } }
    if (part.length > 1 && !part.some((node) => isCrossing[node])) isCrossing[i] = true;
  });

  const lineAt = (node: number, road: number): number => {
    const alongX = Math.abs(nodes[roads[road]!.a]!.x - nodes[roads[road]!.b]!.x) > Math.abs(nodes[roads[road]!.a]!.z - nodes[roads[road]!.b]!.z);
    return (alongX ? nodes[node]!.alongZ : nodes[node]!.alongX) + SETBACK;
  };
  const chains: Route[] = [];
  nodes.forEach((_, node) => { if (isCrossing[node]) for (const road of roadsAt[node]!) chains.push(follow(node, road)); });

  // Join crossings that are too close together.
  const parent = nodes.map((_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  const isInner = (c: Route): boolean => isCrossing[c.nodes.at(-1)!]!
    && c.length < lineAt(c.nodes[0]!, c.roads[0]!) + lineAt(c.nodes.at(-1)!, c.roads.at(-1)!) + SHORTEST_LANE;
  for (const c of chains) if (isInner(c)) parent[root(c.nodes[0]!)] = root(c.nodes.at(-1)!);

  const crossings: Crossing[] = [];
  const crossingOf = new Map<number, number>();
  nodes.forEach((_, node) => {
    if (!isCrossing[node]) return;
    const id = root(node);
    if (!crossingOf.has(id)) crossingOf.set(id, crossings.push({ nodes: [], arms: [], load: 0, loadX: 0, loadZ: 0, lit: false }) - 1);
    crossings[crossingOf.get(id)!]!.nodes.push(node);
  });

  const lanes: Lane[] = [];
  const laneOf = new Int32Array(roads.length * 2).fill(-1);
  const armOf = new Map<number, Arm>();
  const armFor = (node: number, road: number): Arm => {
    const key = road * 2 + (roads[road]!.a === node ? 0 : 1);
    let arm = armOf.get(key);
    if (!arm) {
      const [from, to] = [nodes[node]!, nodes[other(road, node)]!];
      const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      const line = lineAt(node, road);
      arm = { crossing: crossingOf.get(root(node))!, node, dx: (to.x - from.x) / length, dz: (to.z - from.z) / length, half: roads[road]!.half, meets: line - SETBACK, line, ramp: roads[road]!.kind === 'ramp' };
      armOf.set(key, arm);
      crossings[arm.crossing]!.arms.push(arm);
    }
    return arm;
  };
  for (const c of chains) {
    // A dead end cannot happen in a treemap, and chains inside a joined crossing are not lanes.
    if (!isCrossing[c.nodes.at(-1)!] || isInner(c)) continue;
    c.roads.forEach((road, i) => { laneOf[road * 2 + (roads[road]!.a === c.nodes[i] ? 0 : 1)] = lanes.length; });
    const path = lanePath(network, c);
    lanes.push({ path, bends: bendsOf(path), start: 0, end: 0, room: 0, from: armFor(c.nodes[0]!, c.roads[0]!), to: armFor(c.nodes.at(-1)!, c.roads.at(-1)!) });
  }

  for (const route of routes) {
    let lane = -1;
    route.roads.forEach((road, i) => {
      const next = laneOf[road * 2 + (roads[road]!.a === route.nodes[i] ? 0 : 1)]!;
      if (next !== lane && next !== -1 && lane !== -1) {
        const { to } = lanes[lane]!;
        const crossing = crossings[to.crossing]!;
        crossing.load++;
        if (Math.abs(to.dx) > 0.5) crossing.loadX++;
        else crossing.loadZ++;
      }
      if (next !== -1) lane = next;
    });
  }
  const shortest = new Map<Arm, number>();
  for (const lane of lanes) for (const arm of [lane.from, lane.to]) {
    const spare = lane.path.length - lane.from.line - lane.to.line - SHORTEST_LANE;
    shortest.set(arm, Math.min(shortest.get(arm) ?? Infinity, spare));
  }
  const extra = LIT_SETBACK - SETBACK;
  const fits = (c: Crossing): boolean => c.nodes.length === 1 && c.arms.length > 2 && c.arms.every((arm) => !arm.ramp && shortest.get(arm)! > 2 * extra);
  const busy = crossings.filter((c) => c.load >= BUSY && Math.min(c.loadX, c.loadZ) >= 2 && fits(c)).sort((a, b) => b.load - a.load || a.nodes[0]! - b.nodes[0]!);
  // At most a third of the crossings that see any traffic, so that lights stay special.
  const used = crossings.filter((c) => c.load > 0).length;
  for (const crossing of busy.slice(0, Math.min(MAX_LIT, Math.ceil(used / 3)))) {
    crossing.lit = true;
    for (const arm of crossing.arms) arm.line += extra;
  }

  for (const lane of lanes) {
    lane.start = lane.from.line;
    lane.end = lane.path.length - lane.to.line;
    lane.room = Math.max(1, Math.floor((lane.end - lane.start) / (SPACING * 1.25)));
  }
  return { network, lanes, crossings, laneOf };
}

/** Part of a trip: a stretch of one lane, or the way through a crossing. from and to are distances on the trip's path. */
export interface Leg {
  /** -1 for a crossing. */
  lane: number;
  crossing: number;
  from: number; to: number;
  /** Add to a distance on the trip's path to get the place in the lane. */
  offset: number;
}

/** Cuts the path of a trip into legs. */
export function legsOf(plan: StreetPlan, route: Route, path: LanePath): Leg[] {
  const { roads } = plan.network;
  const runs: { lane: number; from: number; to: number }[] = [];
  route.roads.forEach((road, i) => {
    const lane = plan.laneOf[road * 2 + (roads[road]!.a === route.nodes[i] ? 0 : 1)]!;
    const from = i ? path.legEnds[i - 1]! : 0;
    const last = runs.at(-1);
    if (last && last.lane === lane && lane !== -1) last.to = path.legEnds[i]!;
    else runs.push({ lane, from, to: path.legEnds[i]! });
  });

  const legs: Leg[] = [];
  let crossing = -1; // the one before the next lane
  let at = 0;
  const through = (to: number) => {
    if (to - at < 1e-3) return;
    legs.push({ lane: -1, crossing, from: at, to, offset: 0 });
  };
  for (const run of runs) {
    if (run.lane === -1) continue;
    const lane = plan.lanes[run.lane]!;
    const offset = offsetIn(lane.path, path, run.from, run.to);
    const [from, to] = [Math.max(at, lane.start - offset), Math.min(path.length, lane.end - offset)];
    if (crossing === -1) crossing = lane.start - offset > 0 ? lane.from.crossing : lane.to.crossing;
    if (to - from > 1e-3) {
      crossing = lane.from.crossing;
      through(from);
      legs.push({ lane: run.lane, crossing: -1, from, to, offset });
      at = to;
      crossing = lane.to.crossing;
    }
  }
  if (crossing === -1) crossing = plan.crossings.findIndex((c) => c.nodes.includes(route.nodes[0]!));
  through(path.length);
  return legs;
}

/** Compares a trip's path with a lane it follows. In the middle of the lane they are the same line. */
function offsetIn(lane: LanePath, path: LanePath, from: number, to: number): number {
  let [best, offset] = [Infinity, 0];
  for (const t of [0.5, 0.35, 0.65, 0.2, 0.8, 0.05, 0.95]) {
    const s = from + (to - from) * t;
    const p = pointAt(path, s);
    for (let i = 1; i < lane.at.length; i++) {
      const [a, b] = [(i - 1) * 3, i * 3];
      const [dx, dz] = [lane.points[b]! - lane.points[a]!, lane.points[b + 2]! - lane.points[a + 2]!];
      const flat = dx * dx + dz * dz || 1;
      const u = Math.min(1, Math.max(0, ((p[0] - lane.points[a]!) * dx + (p[2] - lane.points[a + 2]!) * dz) / flat));
      const away = Math.hypot(lane.points[a]! + dx * u - p[0], lane.points[a + 2]! + dz * u - p[2]);
      if (away < best - 1e-6) {
        best = away;
        offset = lane.at[i - 1]! + (lane.at[i]! - lane.at[i - 1]!) * u - s;
      }
    }
    if (best < 1e-3) break;
  }
  return offset;
}

function bendsOf(path: LanePath): Lane['bends'] {
  const bends: Lane['bends'] = [];
  if (path.at.length < 3) return bends;
  for (let s = 0; s < path.length; s += 0.35) {
    const [a, b] = [headingAt(path, Math.max(0, s - 0.6)), headingAt(path, Math.min(path.length, s + 0.6))];
    if (a.dx * b.dx + a.dz * b.dz > 0.75) continue;
    const last = bends.at(-1);
    if (last && s - last.to < 0.5) last.to = s;
    else bends.push({ from: s, to: s });
  }
  return bends;
}
