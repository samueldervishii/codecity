import type { Building } from './layout.ts';

type Vec = { x: number; y: number; z: number };

/** Index of the first building a ray hits, or -1. Buildings are tested as boxes. */
export function pick(buildings: readonly Building[], origin: Vec, direction: Vec): number {
  let nearest = Infinity;
  let found = -1;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i] as Building;
    let enter = 0;
    let exit = nearest;
    const slab = (from: number, along: number, low: number, high: number) => {
      const [a, z] = [(low - from) / along, (high - from) / along];
      // A ray parallel to the slab gives NaN or infinities; only NaN needs care.
      if (Number.isNaN(a) || Number.isNaN(z)) return;
      enter = Math.max(enter, Math.min(a, z));
      exit = Math.min(exit, Math.max(a, z));
    };
    slab(origin.x, direction.x, b.x - b.width / 2, b.x + b.width / 2);
    if (enter >= exit) continue;
    slab(origin.z, direction.z, b.z - b.depth / 2, b.z + b.depth / 2);
    if (enter >= exit) continue;
    slab(origin.y, direction.y, b.y, b.y + b.height);
    if (enter >= exit) continue;
    nearest = enter;
    found = i;
  }
  return found;
}
