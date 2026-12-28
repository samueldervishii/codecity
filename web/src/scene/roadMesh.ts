import { BufferAttribute, BufferGeometry } from 'three';
import type { CityLayout } from '../city/layout.ts';
import type { StreetPlan } from '../city/lanes.ts';
import { PAVEMENT } from '../city/people.ts';
import { type RoadNetwork, SIDEWALK, STREET_HALF } from '../city/roads.ts';
import { ZEBRA_AT, ZEBRA_WIDTH } from '../city/walkers.ts';

const LAMP_SPACING = 12;

type Point = [number, number, number];
const Surface = { pavement: 0, road: 1, junction: 2, ramp: 3, wall: 4, zebra: 5, line: 6 } as const;
const PLAIN = 99; // half width of pavement that belongs to no road

/**
 * One flat mesh for all streets. It is drawn without writing depth, in the order
 * built here: pavement, asphalt, junctions, paint, ramps. Later pieces simply cover
 * earlier ones, so nothing flickers where they overlap.
 */
export function roadMesh(layout: CityLayout, { network, crossings }: StreetPlan, loads: Uint32Array): BufferGeometry {
  const position: number[] = [];
  const road: number[] = [];
  const info: number[] = [];
  const quad = (corners: [Point, Point, Point, Point], coordinates: [number, number][], surface: number, half: number, load = 0) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      position.push(...corners[i]!);
      road.push(...coordinates[i]!);
      info.push(surface, half, load);
    }
  };
  /** Level rectangle. Road coordinates run along x or z, with the center line at `middle`. */
  const flat = (x0: number, x1: number, z0: number, z1: number, y: number, alongX: boolean, middle: number, surface: number, half: number, load = 0) => {
    if (x1 - x0 < 1e-4 || z1 - z0 < 1e-4) return;
    const corners: [Point, Point, Point, Point] = [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]];
    quad(corners, corners.map(([x, , z]) => (alongX ? [z - middle, x] : [x - middle, z])), surface, half, load);
  };

  const { nodes } = network;
  const busiest = Math.log1p(loads.reduce((max, load) => Math.max(max, load), 1));
  const pieces = network.roads.map((r, i) => {
    let [a, b] = [nodes[r.a]!, nodes[r.b]!];
    const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
    if (alongX ? a.x > b.x : a.z > b.z) [a, b] = [b, a];
    // Half width of the road crossing at each end, if any.
    const [startCross, endCross] = alongX ? [a.alongZ, b.alongZ] : [a.alongX, b.alongX];
    return { r, a, b, alongX, startCross, endCross, middle: alongX ? a.z : a.x, load: Math.log1p(loads[i]!) / busiest };
  });
  const strip = (p: (typeof pieces)[number], side: number, before: number, after: number, surface: number) => {
    if (p.alongX) flat(p.a.x - before, p.b.x + after, p.middle - side, p.middle + side, p.a.y, true, p.middle, surface, p.r.half, p.load);
    else flat(p.middle - side, p.middle + side, p.a.z - before, p.b.z + after, p.a.y, false, p.middle, surface, p.r.half, p.load);
  };

  layout.buildings.forEach((b, i) => {
    const [halfX, halfZ] = [b.width / 2 + PAVEMENT, b.depth / 2 + PAVEMENT];
    flat(b.x - halfX, b.x + halfX, b.z - halfZ, b.z + halfZ, b.y, true, b.z, Surface.pavement, PLAIN);
    const door = network.doors[i]!;
    const street = nodes[door.node]!;
    const wide = 0.45;
    flat(Math.min(door.x, street.x) - (door.outX ? 0 : wide), Math.max(door.x, street.x) + (door.outX ? 0 : wide),
      Math.min(door.z, street.z) - (door.outZ ? 0 : wide), Math.max(door.z, street.z) + (door.outZ ? 0 : wide), b.y, true, b.z, Surface.pavement, PLAIN);
  });
  const level = pieces.filter((p) => p.r.kind !== 'ramp');
  for (const p of level) {
    const reach = (cross: number) => (cross ? cross + SIDEWALK : 0);
    strip(p, p.r.half + SIDEWALK, reach(p.startCross), reach(p.endCross), Surface.pavement);
  }
  for (const p of level) strip(p, p.r.half, -p.startCross, -p.endCross, Surface.road);
  nodes.forEach((node, i) => {
    if (!node.alongX || !node.alongZ) return;
    const around = network.roadsAt[i]!.map((r) => loads[r]!);
    const load = Math.log1p(Math.max(...around)) / busiest;
    flat(node.x - node.alongZ, node.x + node.alongZ, node.z - node.alongX, node.z + node.alongX, node.y, true, node.z, Surface.junction, PLAIN, load * 0.45);
  });
  for (const crossing of crossings) {
    if (!crossing.lit) continue;
    const { x, y, z } = nodes[crossing.nodes[0]!]!;
    for (const { dx, dz, half, meets } of crossing.arms) {
      /** Rectangle on this arm. Positive `across` is right of the center line, seen from the crossing. */
      const paint = (near: number, far: number, left: number, right: number, surface: number) => {
        const [x0, x1] = [x + dx * near - dz * left, x + dx * far - dz * right];
        const [z0, z1] = [z + dz * near + dx * left, z + dz * far + dx * right];
        const alongX = Math.abs(dx) > 0.5;
        flat(Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1), y, alongX, alongX ? z : x, surface, PLAIN);
      };
      const middle = meets + ZEBRA_AT;
      paint(middle - ZEBRA_WIDTH / 2, middle + ZEBRA_WIDTH / 2, -half + 0.06, half - 0.06, Surface.zebra);
      paint(meets + 0.7, meets + 0.76, -half + 0.12, -0.06, Surface.line);
    }
  }
  for (const p of pieces) {
    if (p.r.kind !== 'ramp') continue;
    const { a, b, alongX } = p;
    const side = STREET_HALF;
    const at = (end: typeof a, across: number, y = end.y): Point => (alongX ? [end.x, y, end.z + across] : [end.x + across, y, end.z]);
    const base = Math.min(a.y, b.y);
    for (const s of [-side, side]) quad([at(a, s, base), at(b, s, base), at(b, s), at(a, s)], [[0, 0], [0, 0], [0, 0], [0, 0]], Surface.wall, PLAIN);
    const along = (end: typeof a) => (alongX ? end.x : end.z);
    quad([at(a, -side), at(a, side), at(b, side), at(b, -side)], [[-side, along(a)], [side, along(a)], [side, along(b)], [-side, along(b)]], Surface.ramp, side, p.load);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('aRoad', new BufferAttribute(new Float32Array(road), 2));
  geometry.setAttribute('aInfo', new BufferAttribute(new Float32Array(info), 3));
  return geometry;
}

/** Where lamps stand: on alternating sides, at fixed distances. */
export function lamps(network: RoadNetwork): { x: number; y: number; z: number; towardX: number; towardZ: number }[] {
  const found: ReturnType<typeof lamps> = [];
  for (const r of network.roads) {
    if (r.kind === 'ramp') continue;
    const [a, b] = [network.nodes[r.a]!, network.nodes[r.b]!];
    const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
    const [start, end] = alongX ? [a.x, b.x] : [a.z, b.z];
    const [low, high] = [Math.min(start, end), Math.max(start, end)];
    const crossings = [[start, alongX ? a.alongZ : a.alongX], [end, alongX ? b.alongZ : b.alongX]].filter(([, half]) => half! > 0);
    for (let k = Math.ceil(low / LAMP_SPACING); k * LAMP_SPACING < high; k++) {
      const at = k * LAMP_SPACING;
      if (crossings.some(([where, half]) => Math.abs(at - where!) < half! + 0.5)) continue; // not in the middle of a junction
      const side = (((k % 2) + 2) % 2 === 0 ? 1 : -1);
      const across = side * (r.half + 0.22);
      found.push({
        x: alongX ? at : a.x + across, y: a.y, z: alongX ? a.z + across : at, towardX: alongX ? 0 : -side, towardZ: alongX ? -side : 0,
      });
    }
  }
  return found;
}
