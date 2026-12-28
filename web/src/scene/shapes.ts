import type { ShapeId } from '@codeverse/shared';
import { BufferAttribute, InstancedBufferGeometry } from 'three';

export type Point = [x: number, z: number];

/**
 * Building silhouettes, as stacks of upright prisms in a unit box: x and z from
 * -0.5 to 0.5, y from 0 to 1. Besides position and normal, vertices carry:
 *  aU     0..1 along a wall; on roofs 0 at the center and 1 at the edge
 *  aWall  direction and length of the wall, before scaling; zero on round walls
 *  aTop   top of this tier
 */
export function buildingShape(shape: ShapeId): InstancedBufferGeometry {
  const mesh = new Prisms();
  for (const { outline, bottom, top } of tiersOf(shape)) mesh.add(outline, bottom, top, isRound(shape));
  return mesh.build();
}

export interface Tier {
  outline: Point[];
  /** Side of the square around the outline. */
  size: number;
  bottom: number;
  top: number;
}

export function tiersOf(shape: ShapeId): Tier[] {
  switch (shape) {
    case 'setback': // three tiers, like an Art Deco tower
      return [{ outline: box(1), size: 1, bottom: 0, top: 0.58 }, { outline: box(0.78), size: 0.78, bottom: 0.58, top: 0.86 }, { outline: box(0.52), size: 0.52, bottom: 0.86, top: 1 }];
    case 'slab': // flat slab with a small rooftop block
      return [{ outline: box(1), size: 1, bottom: 0, top: 0.93 }, { outline: box(0.42), size: 0.42, bottom: 0.93, top: 1 }];
    case 'cylinder':
      return [{ outline: ring(28), size: 1, bottom: 0, top: 1 }];
    case 'octagon':
      return [{ outline: octagon(1), size: 1, bottom: 0, top: 0.88 }, { outline: octagon(0.7), size: 0.7, bottom: 0.88, top: 1 }];
    case 'block':
      return [{ outline: box(1), size: 1, bottom: 0, top: 1 }];
  }
}

export const isRound = (shape: ShapeId): boolean => shape === 'cylinder';

const box = (size: number): Point[] => [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([x, z]) => [x! * size / 2, z! * size / 2]);
const octagon = (size: number): Point[] => {
  const [a, b] = [size / 2, size * 0.21];
  return [[-a, -b], [-a, b], [-b, a], [b, a], [a, b], [a, -b], [b, -a], [-b, -a]];
};
const ring = (count: number): Point[] => Array.from({ length: count }, (_, i) => {
  const angle = -(i / count) * 2 * Math.PI;
  return [Math.cos(angle) / 2, Math.sin(angle) / 2];
});

class Prisms {
  readonly #position: number[] = [];
  readonly #normal: number[] = [];
  readonly #u: number[] = [];
  readonly #wall: number[] = [];
  readonly #top: number[] = [];

  /** Adds walls and a roof. Outline points go counterclockwise seen from above. */
  add(outline: Point[], bottom: number, top: number, round: boolean): void {
    const count = outline.length;
    for (let i = 0; i < count; i++) {
      const a = outline[i] as Point;
      const b = outline[(i + 1) % count] as Point;
      const wall: Point = [b[0] - a[0], b[1] - a[1]];
      const length = Math.hypot(...wall);
      const flat: Point = [-wall[1] / length, wall[0] / length];
      const normal = (p: Point): Point => (round ? [p[0] * 2, p[1] * 2] : flat);
      const [u0, u1] = round ? [i / count, (i + 1) / count] : [0, 1];
      const corner = (p: Point, y: number, u: number) => {
        const n = normal(p);
        this.#vertex([p[0], y, p[1]], [n[0], 0, n[1]], u, round ? [0, 0] : wall, top);
      };
      corner(a, bottom, u0); corner(b, bottom, u1); corner(b, top, u1);
      corner(a, bottom, u0); corner(b, top, u1); corner(a, top, u0);
      const roof = (p: Point, u: number) => this.#vertex([p[0], top, p[1]], [0, 1, 0], u, [0, 0], top);
      roof([0, 0], 0); roof(a, 1); roof(b, 1);
    }
  }

  #vertex(position: number[], normal: number[], u: number, wall: Point, top: number): void {
    this.#position.push(...position);
    this.#normal.push(...normal);
    this.#u.push(u);
    this.#wall.push(...wall);
    this.#top.push(top);
  }

  build(): InstancedBufferGeometry {
    const geometry = new InstancedBufferGeometry();
    const set = (name: string, data: number[], size: number) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
    set('position', this.#position, 3);
    set('normal', this.#normal, 3);
    set('aU', this.#u, 1);
    set('aWall', this.#wall, 2);
    set('aTop', this.#top, 1);
    return geometry;
  }
}
