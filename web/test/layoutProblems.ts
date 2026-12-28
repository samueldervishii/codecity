import type { CityGraph } from '@codeverse/shared';
import { AVENUE, type CityLayout, type District, MIN_SIDE, STREET } from '../src/city/layout.ts';

interface Area { id: string; x: number; z: number; width: number; depth: number }
const SLACK = 1e-6;

/** Free space between two rectangles; negative if they overlap. */
const gap = (a: Area, b: Area): number =>
  Math.max(Math.abs(a.x - b.x) - (a.width + b.width) / 2, Math.abs(a.z - b.z) - (a.depth + b.depth) / 2);
/** Smallest distance from an inner rectangle to the edge of an outer one; negative if it sticks out. */
const margin = (inner: Area, outer: Area): number =>
  Math.min((outer.width - inner.width) / 2 - Math.abs(outer.x - inner.x), (outer.depth - inner.depth) / 2 - Math.abs(outer.z - inner.z));

/** Checks a layout by brute force, without relying on how it was made. */
export function layoutProblems(graph: Pick<CityGraph, 'nodes'>, city: CityLayout): string[] {
  const problems: string[] = [];
  const files = graph.nodes.filter((n) => n.kind === 'file');
  if (city.buildings.length !== files.length) problems.push(`${city.buildings.length} buildings for ${files.length} files`);
  const districts = new Map(city.districts.map((d) => [d.id, d]));
  const home = new Map(files.map((f) => [f.id, districts.get(f.parent)]));
  const { buildings } = city;
  for (let i = 0; i < buildings.length; i++) {
    const a = buildings[i]!;
    const own = home.get(a.id);
    if (!own || margin(a, own) < 0 || a.y !== own.y) problems.push(`${a.id} is not on its district`);
    if (Math.min(a.width, a.depth) < MIN_SIDE * 0.65) problems.push(`${a.id} is too small`);
    for (let j = i + 1; j < buildings.length; j++) if (gap(a, buildings[j]!) < STREET - SLACK) problems.push(`${a.id} is too close to ${buildings[j]!.id}`);
    for (const d of city.districts) {
      if (d === own || isInside(a.id, d)) continue;
      if (gap(a, d) < -SLACK) problems.push(`${a.id} stands in ${d.id}`);
    }
  }
  for (const [i, a] of city.districts.entries()) for (const b of city.districts.slice(i + 1)) {
    if (isInside(b.id, a)) { if (margin(b, a) < 0) problems.push(`${b.id} sticks out of ${a.id}`); }
    else if (!isInside(a.id, b) && gap(a, b) < AVENUE - SLACK) problems.push(`${a.id} is too close to ${b.id}`);
  }
  return problems;
}

const isInside = (id: string, district: District): boolean => district.id === '.' || id.startsWith(`${district.id}/`);
