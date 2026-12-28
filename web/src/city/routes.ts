import type { RoadNetwork } from './roads.ts';

/** Roads from one door to another. */
export interface Route {
  /** Nodes passed, first to last. */
  nodes: number[];
  /** Road between each node and the next. */
  roads: number[];
  length: number;
}

/**
 * Shortest routes from one node to several others, in the order of `targets`.
 * With few targets the search heads toward them (A*); with many it spreads evenly (Dijkstra).
 */
export function shortestRoutes(network: RoadNetwork, from: number, targets: readonly number[]): (Route | null)[] {
  const count = network.nodes.length;
  const distance = new Float64Array(count).fill(Infinity);
  const via = new Int32Array(count).fill(-1);
  const settled = new Uint8Array(count);
  const waiting = new Set(targets);
  const heap = new Heap();
  const goals = targets.length <= 4 ? targets.map((target) => network.nodes[target]!) : [];
  // Roads run along x and z, so no way is shorter than this.
  const atLeast = (node: number): number => {
    const { x, z } = network.nodes[node]!;
    return goals.length ? Math.min(...goals.map((goal) => Math.abs(goal.x - x) + Math.abs(goal.z - z))) : 0;
  };
  distance[from] = 0;
  heap.push(from, 0);
  while (waiting.size > 0) {
    const node = heap.pop();
    if (node === -1) break;
    if (settled[node]) continue;
    settled[node] = 1;
    waiting.delete(node);
    for (const index of network.roadsAt[node]!) {
      const road = network.roads[index]!;
      const next = road.a === node ? road.b : road.a;
      const total = distance[node]! + road.length;
      if (total < distance[next]! - 1e-9) {
        distance[next] = total;
        via[next] = index;
        heap.push(next, total + atLeast(next));
      }
    }
  }
  return targets.map((target) => {
    if (!settled[target]) return null;
    const nodes = [target];
    const roads: number[] = [];
    for (let at = target; at !== from;) {
      const index = via[at]!;
      const road = network.roads[index]!;
      at = road.a === at ? road.b : road.a;
      roads.push(index);
      nodes.push(at);
    }
    return { nodes: nodes.reverse(), roads: roads.reverse(), length: distance[target]! };
  });
}

export const reversed = (route: Route): Route =>
  ({ nodes: [...route.nodes].reverse(), roads: [...route.roads].reverse(), length: route.length });

/** Binary heap of nodes. Equal distances leave in order of node number, so results never vary. */
class Heap {
  readonly #nodes: number[] = [];
  readonly #keys: number[] = [];

  push(node: number, key: number): void {
    let i = this.#nodes.push(node) - 1;
    this.#keys.push(key);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.#less(i, parent)) break;
      this.#swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    if (this.#nodes.length === 0) return -1;
    this.#swap(0, this.#nodes.length - 1);
    const top = this.#nodes.pop()!;
    this.#keys.pop();
    for (let i = 0; ;) {
      let least = i;
      for (const child of [2 * i + 1, 2 * i + 2]) if (child < this.#nodes.length && this.#less(child, least)) least = child;
      if (least === i) return top;
      this.#swap(i, least);
      i = least;
    }
  }

  #less(i: number, j: number): boolean {
    return this.#keys[i]! < this.#keys[j]! || (this.#keys[i] === this.#keys[j] && this.#nodes[i]! < this.#nodes[j]!);
  }

  #swap(i: number, j: number): void {
    [this.#nodes[i], this.#nodes[j]] = [this.#nodes[j]!, this.#nodes[i]!];
    [this.#keys[i], this.#keys[j]] = [this.#keys[j]!, this.#keys[i]!];
  }
}

/** The line a car follows: the right-hand lane of a route, with rounded corners. */
export interface LanePath {
  /** x, y, z of each point. */
  points: Float32Array;
  /** Distance from the start to each point. */
  at: Float32Array;
  length: number;
  /** Road driven at each stretch, times 2, plus 1 when driven from b to a. */
  legs: Int32Array;
  /** Distance at which each leg ends. */
  legEnds: Float32Array;
}

type Point = [x: number, y: number, z: number];

export function lanePath(network: RoadNetwork, route: Route): LanePath {
  const stretches = route.roads.map((index, i) => {
    const road = network.roads[index]!;
    const from = network.nodes[route.nodes[i]!]!;
    const to = network.nodes[route.nodes[i + 1]!]!;
    const flat = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    const [dx, dz] = [(to.x - from.x) / flat, (to.z - from.z) / flat];
    const lane = road.half / 2;
    // Right of the driving direction, with y pointing up.
    const [ox, oz] = [-dz * lane, dx * lane];
    return {
      dx, dz, ox, oz, flat, leg: index * 2 + (road.a === route.nodes[i] ? 0 : 1),
      start: [from.x + ox, from.y, from.z + oz] as Point, end: [to.x + ox, to.y, to.z + oz] as Point,
    };
  });

  // Where lanes meet at a turn, both stretches end at the crossing of the two lanes.
  for (let i = 1; i < stretches.length; i++) {
    const [a, b] = [stretches[i - 1]!, stretches[i]!];
    if (Math.abs(a.dx * b.dx + a.dz * b.dz) > 0.5) continue;
    const node = network.nodes[route.nodes[i]!]!;
    a.end = [node.x + a.ox + b.ox, node.y, node.z + a.oz + b.oz];
    b.start = [...a.end];
  }
  const points: Point[] = [];
  const legEnds: number[] = [];
  let length = 0;
  /** Leaves out points close to the last one: tiny stretches can point anywhere, and cars would twitch there. */
  const add = (p: Point, least = 0.2) => {
    const last = points.at(-1);
    const step = last ? Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) : 0;
    if (last && step < least) return;
    length += step;
    points.push(p);
  };
  stretches.forEach((s, i) => {
    const next = stretches[i + 1];
    const forward = (s.end[0] - s.start[0]) * s.dx + (s.end[2] - s.start[2]) * s.dz;
    if (forward <= 0.02) { // two turns closer together than the lanes are wide: cut through the middle
      add(mix(s.start, s.end, 0.5));
      if (next) next.start = mix(s.start, s.end, 0.5);
      legEnds.push(length);
      return;
    }
    add(s.start);
    const turns = next !== undefined && Math.abs(s.dx * next.dx + s.dz * next.dz) < 0.5;
    const ahead = next ? (next.end[0] - next.start[0]) * next.dx + (next.end[2] - next.start[2]) * next.dz : 0;
    if (!next || !turns || ahead <= 0.02) {
      if (next && !turns) { // the lane shifts sideways where a street widens into an avenue
        const shift = Math.min(1.2, forward / 2);
        add(mix(s.start, s.end, 1 - shift / forward));
        next.start = mix(next.start, next.end, Math.min(0.5, 1.2 / Math.max(ahead, 0.01)));
      } else add(s.end, next ? undefined : 1e-4);
      legEnds.push(length);
      return;
    }
    const radius = Math.min(0.9, forward / 2, ahead / 2);
    const [enter, leave] = [mix(s.end, s.start, radius / forward), mix(next.start, next.end, radius / ahead)];
    add(enter);
    for (const t of [0.25, 0.5]) add(mix(mix(enter, s.end, t), mix(s.end, leave, t), t));
    legEnds.push(length);
    add(mix(mix(enter, s.end, 0.75), mix(s.end, leave, 0.75), 0.75));
    add(leave);
    next.start = leave;
  });
  if (legEnds.length) legEnds[legEnds.length - 1] = length;

  const at = new Float32Array(points.length);
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1]!, points[i]!];
    at[i] = at[i - 1]! + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  }
  return { points: new Float32Array(points.flat()), at, length, legs: Int32Array.from(stretches, (s) => s.leg), legEnds: Float32Array.from(legEnds) };
}

const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Index of the stretch of a path that holds a distance. */
export function stretchAt(path: Pick<LanePath, 'at'>, distance: number): number {
  let [low, high] = [0, path.at.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (path.at[middle]! <= distance) low = middle;
    else high = middle;
  }
  return low;
}

export function pointAt(path: LanePath, distance: number): Point {
  const i = stretchAt(path, distance);
  const { points, at } = path;
  const span = at[i + 1]! - at[i]! || 1;
  const t = (distance - at[i]!) / span; // beyond the ends, straight on
  const value = (k: number) => points[i * 3 + k]! + (points[i * 3 + 3 + k]! - points[i * 3 + k]!) * t;
  return [value(0), value(1), value(2)];
}

/** Direction of a path at a distance, seen from above. */
export function headingAt({ points, at }: LanePath, distance: number): { dx: number; dz: number } {
  const i = stretchAt({ at }, distance) * 3;
  const [dx, dz] = [points[i + 3]! - points[i]!, points[i + 5]! - points[i + 2]!];
  const flat = Math.hypot(dx, dz) || 1;
  return { dx: dx / flat, dz: dz / flat };
}
