import type { ShapeId } from '@codeverse/shared';
import { BufferAttribute, BufferGeometry } from 'three';
import type { Floor } from '../city/floors.ts';
import type { Building } from '../city/layout.ts';
import { pick } from '../city/pick.ts';
import { type Tier, tiersOf } from './shapes.ts';

/** Part of a floor inside one tier of the building. from and to go from 0 to 1. */
export interface Piece { floor: number; tier: Tier; from: number; to: number }

export const piecesOf = (floors: readonly Floor[], shape: ShapeId): Piece[] =>
  floors.flatMap(({ from, to }, floor) => tiersOf(shape)
    .map((tier) => ({ floor, tier, from: Math.max(from, tier.bottom), to: Math.min(to, tier.top) }))
    .filter((piece) => piece.to - piece.from > 1e-4));

type Vec = { x: number; y: number; z: number };

/** Index of the floor a ray hits first, or -1. */
export function pickFloor(building: Building, pieces: readonly Piece[], origin: Vec, direction: Vec): number {
  const boxes = pieces.map(({ tier, from, to }) => ({
    ...building, width: building.width * tier.size, depth: building.depth * tier.size,
    y: building.y + from * building.height, height: (to - from) * building.height,
  }));
  return pieces[pick(boxes, origin, direction)]?.floor ?? -1;
}

/** Size of the floors, compared to the glass around them. */
export const INSET = 0.8;

/** One solid block per piece, with small gaps between floors. Coordinates are relative to the building's base. */
export function floorGeometry(building: Building, floors: readonly Floor[], pieces: readonly Piece[]): BufferGeometry {
  const [position, normal, floorOf, kind, order, edges]: number[][] = [[], [], [], [], [], []];
  for (const { floor, tier, from, to } of pieces) {
    const gap = Math.min(0.11, (to - from) * building.height * 0.16);
    const [low, high] = [from * building.height + gap, to * building.height - gap];
    const outline = tier.outline.map(([x, z]) => [x * building.width * INSET, z * building.depth * INSET] as const);
    const add = (points: [number, number, number][], n: [number, number, number], toEdges: [number, number][]) => {
      for (const [i, point] of points.entries()) {
        position!.push(...point);
        edges!.push(...toEdges[i]!);
        normal!.push(...n);
        floorOf!.push(floor);
        kind!.push({ ground: 0, function: 1, group: 2 }[floors[floor]!.kind]);
        order!.push(from);
      }
    };
    const tall = high - low;
    const half = Math.min(building.width, building.depth) * tier.size * INSET * 0.5;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const length = Math.hypot(dx, dz);
      const [p, q, r, s]: [number, number, number][] = [[a[0], low, a[1]], [b[0], low, b[1]], [b[0], high, b[1]], [a[0], high, a[1]]];
      add([p!, q!, r!, p!, r!, s!], [-dz / length, 0, dx / length], [[0, tall], [0, tall], [tall, 0], [0, tall], [tall, 0], [tall, 0]]);
      add([[0, high, 0], s!, r!], [0, 1, 0], [[half, half], [0, half], [0, half]]);
      add([[0, low, 0], q!, p!], [0, -1, 0], [[half, half], [0, half], [0, half]]);
    });
  }
  const geometry = new BufferGeometry();
  const set = (name: string, data: number[], size: number) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  set('position', position!, 3);
  set('normal', normal!, 3);
  set('aFloor', floorOf!, 1);
  set('aKind', kind!, 1);
  set('aOrder', order!, 1);
  set('aEdges', edges!, 2);
  return geometry;
}
