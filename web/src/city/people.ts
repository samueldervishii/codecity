import type { Edge } from '@codeverse/shared';
import { type CityLayout, hash } from './layout.ts';

export const MAX_CROWD = 12;
export const MAX_PEOPLE = 8000;
/** Width of the pavement around each building. */
export const PAVEMENT = 0.7;

/** Someone walking around a building. */
export interface Pedestrian {
  building: number;
  /** Half sizes of the rectangle walked. */
  halfX: number; halfZ: number;
  /** Where on the rectangle the walk starts, 0 to 1. */
  start: number;
  /** Units per second. Negative walks the other way. */
  speed: number;
  /** 0 to 1, for clothes and size. */
  look: number;
}

/** Number of files that import each building, in building order. */
export function countImporters(layout: CityLayout, edges: readonly Edge[]): Uint32Array {
  const index = new Map(layout.buildings.map((b, i) => [b.id, i]));
  const counts = new Uint32Array(layout.buildings.length);
  for (const edge of edges) {
    const target = index.get(edge.target);
    if (edge.kind === 'imports' && target !== undefined) counts[target]!++; // one edge per pair of files
  }
  return counts;
}

/** One person per importing file, up to `perBuilding`, which shrinks if the whole city would get too crowded. */
export function populate(layout: CityLayout, importers: Uint32Array, limit = MAX_PEOPLE): { people: Pedestrian[]; perBuilding: number } {
  let perBuilding = MAX_CROWD;
  const total = () => importers.reduce((sum, count) => sum + Math.min(count, perBuilding), 0);
  while (perBuilding > 1 && total() > limit) perBuilding--;
  const people: Pedestrian[] = [];
  layout.buildings.forEach((b, building) => {
    for (let i = 0; i < Math.min(importers[building]!, perBuilding) && people.length < limit; i++) {
      const seed = hash(`${b.id}#${i}`);
      const part = (shift: number) => ((seed >>> shift) & 0xff) / 255;
      const away = 0.2 + 0.36 * part(0);
      people.push({
        building, halfX: b.width / 2 + away, halfZ: b.depth / 2 + away, start: part(8),
        speed: (0.35 + 0.35 * part(16)) * (seed & 1 ? 1 : -1), look: part(24),
      });
    }
  });
  return { people, perBuilding };
}
