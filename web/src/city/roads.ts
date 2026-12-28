import { AVENUE, type Building, type CityLayout, DISTRICT_PADDING, type District } from './layout.ts';
import { inset, type Rect } from './treemap.ts';

/** Half widths, from the center line to the curb. One lane each way. */
export const STREET_HALF = 0.85;
export const AVENUE_HALF = 1.6;
export const SIDEWALK = 0.6;

export interface RoadNode {
  x: number; y: number; z: number;
  /** Half widths of the roads that run along x and along z here. 0 if none does. */
  alongX: number; alongZ: number;
}

export interface Road {
  a: number; b: number;
  length: number;
  /** From the center line to the curb. */
  half: number;
  kind: 'street' | 'avenue' | 'ramp';
}

/** Where a building meets the street. */
export interface Door {
  /** Middle of the wall, at the foot of the building. */
  x: number; y: number; z: number;
  /** Direction out of the door, along x or z. */
  outX: number; outZ: number;
  /** Node on the center line in front of the door. */
  node: number;
}

export interface RoadNetwork {
  nodes: RoadNode[];
  roads: Road[];
  /** One per building, in the same order. */
  doors: Door[];
  /** Roads at each node. Sorted, so that searches are repeatable. */
  roadsAt: number[][];
}

const SAME = 1e-3;

/**
 * Streets follow the borders between lots, which the treemap leaves free, so no
 * road can touch a building. Lots of one district always share borders, which
 * connects them, and ramps connect each district to the one around it.
 */
export function buildRoads(layout: CityLayout): RoadNetwork {
  const network: RoadNetwork = { nodes: [], roads: [], doors: [], roadsAt: [] };
  const content = layout.districts.map((): { lots: Lot[]; buildings: number[] } => ({ lots: [], buildings: [] }));
  layout.districts.forEach((district, index) => {
    if (district.lot) content[district.parent]!.lots.push({ rect: district.lot, district: index });
  });
  layout.buildings.forEach((building, index) => {
    content[building.district]!.lots.push({ rect: building.lot, district: -1 });
    content[building.district]!.buildings.push(index);
  });

  /** Outer ends of each district's ramps, waiting to be tied to the surrounding streets. */
  const ramps = layout.districts.map((district): Stop[] => (district.lot ? rampsOf(district, district.lot) : []));
  layout.districts.forEach((district, index) => {
    const { lots, buildings } = content[index]!;
    const area = inset(rectOf(district), DISTRICT_PADDING);
    const doors = buildings.map((i) => doorOf(layout.buildings[i]!));
    const stops: Stop[] = [
      ...doors.map((d) => d.stop),
      ...ramps[index]!.map((ramp) => ({ x: ramp.innerX!, z: ramp.innerZ!, ramp })),
      ...lots.flatMap((lot) => (lot.district === -1 ? [] : ramps[lot.district]!)),
    ];
    const found = districtStreets(network, area, lots, stops, district.y);
    buildings.forEach((building, i) => { network.doors[building] = { ...doors[i]!.door, node: found[i]! }; });
    stops.forEach((stop, i) => {
      if (stop.ramp) stop.ramp.top = found[i];
      else if (stop.innerX !== undefined) stop.foot = found[i];
    });
  });

  layout.districts.forEach((district, index) => {
    if (!district.lot) return;
    const outside = layout.districts[district.parent]!;
    for (const ramp of ramps[index]!) {
      // From the street: across the curb, up the slope, over the platform's edge, to the inner street.
      const [dx, dz] = [Math.sign(ramp.innerX! - ramp.x), Math.sign(ramp.innerZ! - ramp.z)];
      const toEdge = Math.abs(ramp.innerX! - ramp.x) + Math.abs(ramp.innerZ! - ramp.z) - DISTRICT_PADDING;
      const toRamp = toEdge - (AVENUE / 2 - AVENUE_HALF);
      const low = addNode(network, ramp.x + dx * toRamp, outside.y, ramp.z + dz * toRamp);
      const high = addNode(network, ramp.x + dx * toEdge, district.y, ramp.z + dz * toEdge);
      addRoad(network, ramp.foot!, low, STREET_HALF, 'street');
      addRoad(network, low, high, STREET_HALF, 'ramp');
      addRoad(network, high, ramp.top!, STREET_HALF, 'street');
    }
  });
  return network;
}

interface Lot { rect: Rect; /** Index of the district on it, or -1 for a building. */ district: number }

/** A point that must become a node of a district's streets. */
interface Stop {
  x: number; z: number;
  /** For ramps, seen from outside: the matching point on the inner street. */
  innerX?: number; innerZ?: number;
  foot?: number; top?: number;
  ramp?: Stop;
}

const rectOf = (d: District): Rect => ({ x: d.x - d.width / 2, z: d.z - d.depth / 2, width: d.width, depth: d.depth });

/** One ramp in the middle of each side; small districts only get one. */
function rampsOf(district: District, lot: Rect): Stop[] {
  const inner = inset(rectOf(district), DISTRICT_PADDING);
  const sides: (Stop & { length: number })[] = [
    { x: district.x, z: lot.z + lot.depth, innerX: district.x, innerZ: inner.z + inner.depth, length: inner.width },
    { x: lot.x + lot.width, z: district.z, innerX: inner.x + inner.width, innerZ: district.z, length: inner.depth },
    { x: district.x, z: lot.z, innerX: district.x, innerZ: inner.z, length: inner.width },
    { x: lot.x, z: district.z, innerX: inner.x, innerZ: district.z, length: inner.depth },
  ];
  const long = sides.filter((side) => side.length > 24);
  return long.length ? long : sides.slice(0, 1);
}

/** The door faces the nearest street. */
function doorOf(b: Building): { door: Omit<Door, 'node'>; stop: Stop } {
  const { lot } = b;
  const options = [
    { outX: 0, outZ: 1, gap: lot.z + lot.depth - (b.z + b.depth / 2) },
    { outX: 1, outZ: 0, gap: lot.x + lot.width - (b.x + b.width / 2) },
    { outX: 0, outZ: -1, gap: b.z - b.depth / 2 - lot.z },
    { outX: -1, outZ: 0, gap: b.x - b.width / 2 - lot.x },
  ];
  // Both sides of a centered building are equally close; rounding must not decide.
  const best = options.reduce((a, o) => (o.gap < a.gap - SAME ? o : a));
  const x = b.x + best.outX * b.width / 2;
  const z = b.z + best.outZ * b.depth / 2;
  return {
    door: { x, y: b.y, z, outX: best.outX, outZ: best.outZ },
    stop: { x: x + best.outX * best.gap, z: z + best.outZ * best.gap },
  };
}

/** Lays the streets of one district and returns the node of each stop. */
function districtStreets(network: RoadNetwork, area: Rect, lots: Lot[], stops: Stop[], y: number): number[] {
  const edges = lots.length ? lots.map((lot) => lot.rect) : [area];
  const xs = snapper([...edges.flatMap((r) => [r.x, r.x + r.width]), ...stops.map((s) => s.x)]);
  const zs = snapper([...edges.flatMap((r) => [r.z, r.z + r.depth]), ...stops.map((s) => s.z)]);

  // For each street line: the stretches covered by lot borders, and the points on it.
  const lines = new Map<string, { vertical: boolean; at: number; stretches: [number, number][]; points: Set<number> }>();
  const line = (vertical: boolean, at: number) => {
    const key = `${vertical ? 'x' : 'z'}${at}`;
    let entry = lines.get(key);
    if (!entry) lines.set(key, entry = { vertical, at, stretches: [], points: new Set() });
    return entry;
  };
  const nodes = new Map<string, number>();
  const nodeAt = (x: number, z: number) => {
    const key = `${x},${z}`;
    let node = nodes.get(key);
    if (node === undefined) nodes.set(key, node = addNode(network, xs.value(x), y, zs.value(z)));
    return node;
  };
  for (const rect of edges) {
    const [x0, x1, z0, z1] = [xs.index(rect.x), xs.index(rect.x + rect.width), zs.index(rect.z), zs.index(rect.z + rect.depth)];
    for (const x of [x0, x1]) { const l = line(true, x); l.stretches.push([z0, z1]); l.points.add(z0).add(z1); }
    for (const z of [z0, z1]) { const l = line(false, z); l.stretches.push([x0, x1]); l.points.add(x0).add(x1); }
  }
  const placed = stops.map((stop) => {
    const [x, z] = [xs.index(stop.x), zs.index(stop.z)];
    lines.get(`x${x}`)?.points.add(z);
    lines.get(`z${z}`)?.points.add(x);
    return nodeAt(x, z);
  });

  for (const { vertical, at, stretches, points } of lines.values()) {
    const across = vertical ? zs : xs;
    const sorted = [...points].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const [from, to] = [sorted[i - 1]!, sorted[i]!];
      if (!stretches.some(([start, end]) => start <= from && to <= end)) continue;
      const middle = (across.value(from) + across.value(to)) / 2;
      const position = (vertical ? xs : zs).value(at);
      const wide = [-1, 1].every((side) => hasRoom(lots, area, position + side * 0.5, middle, vertical));
      addRoad(network, vertical ? nodeAt(at, from) : nodeAt(from, at), vertical ? nodeAt(at, to) : nodeAt(to, at),
        wide ? AVENUE_HALF : STREET_HALF, wide ? 'avenue' : 'street');
    }
  }
  return placed;
}

/** Room for an avenue: a district or the open edge of the platform, not a building. */
function hasRoom(lots: Lot[], area: Rect, across: number, along: number, vertical: boolean): boolean {
  const [x, z] = vertical ? [across, along] : [along, across];
  if (x < area.x || z < area.z || x > area.x + area.width || z > area.z + area.depth) return lots.some((lot) => lot.district !== -1);
  const lot = lots.find(({ rect: r }) => x >= r.x && x <= r.x + r.width && z >= r.z && z <= r.z + r.depth);
  return lot !== undefined && lot.district !== -1;
}

/** Gives coordinates that differ only by rounding the same index. */
function snapper(values: number[]) {
  const kept: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) if (!kept.length || value - kept.at(-1)! > SAME) kept.push(value);
  return {
    value: (index: number): number => kept[index]!,
    index(value: number): number {
      let [low, high] = [0, kept.length - 1];
      while (low < high) { // last kept value that is not clearly larger
        const middle = (low + high + 1) >> 1;
        if (kept[middle]! <= value + SAME / 10) low = middle;
        else high = middle - 1;
      }
      return low;
    },
  };
}

function addNode(network: RoadNetwork, x: number, y: number, z: number): number {
  network.roadsAt.push([]);
  return network.nodes.push({ x, y, z, alongX: 0, alongZ: 0 }) - 1;
}

function addRoad(network: RoadNetwork, a: number, b: number, half: number, kind: Road['kind']): void {
  const [from, to] = [network.nodes[a]!, network.nodes[b]!];
  const index = network.roads.push({ a, b, half, kind, length: Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) }) - 1;
  const alongX = Math.abs(to.x - from.x) > Math.abs(to.z - from.z);
  for (const [id, node] of [[a, from], [b, to]] as const) {
    network.roadsAt[id]!.push(index);
    if (alongX) node.alongX = Math.max(node.alongX, half);
    else node.alongZ = Math.max(node.alongZ, half);
  }
}
