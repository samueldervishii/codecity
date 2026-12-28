import type { CityLayout } from '../src/city/layout.ts';
import { type RoadNetwork, SIDEWALK } from '../src/city/roads.ts';

/** Checks a road network by brute force against the buildings and platforms. */
export function roadProblems(city: CityLayout, network: RoadNetwork): string[] {
  const problems: string[] = [];
  const { nodes, roads, doors } = network;

  const reached = new Set([0]);
  for (const node of reached) for (const index of network.roadsAt[node] ?? []) reached.add(roads[index]!.a).add(roads[index]!.b);
  if (reached.size !== nodes.length) problems.push(`${nodes.length - reached.size} nodes are cut off`);
  if (doors.length !== city.buildings.length) problems.push('some buildings have no door');

  const areas = roads.map((road) => {
    const [a, b] = [nodes[road.a]!, nodes[road.b]!];
    if (Math.abs(a.x - b.x) > 1e-2 && Math.abs(a.z - b.z) > 1e-2) problems.push('a road runs diagonally');
    if (road.kind !== 'ramp' && a.y !== b.y) problems.push('a flat road changes height');
    const side = road.half + (road.kind === 'ramp' ? 0 : SIDEWALK);
    const alongX = Math.abs(a.x - b.x) > Math.abs(a.z - b.z);
    return {
      x0: Math.min(a.x, b.x) - (alongX ? 0 : side), x1: Math.max(a.x, b.x) + (alongX ? 0 : side),
      z0: Math.min(a.z, b.z) - (alongX ? side : 0), z1: Math.max(a.z, b.z) + (alongX ? side : 0), low: Math.min(a.y, b.y), kind: road.kind,
    };
  });
  city.buildings.forEach((b, i) => {
    const [x0, x1, z0, z1] = [b.x - b.width / 2, b.x + b.width / 2, b.z - b.depth / 2, b.z + b.depth / 2];
    if (areas.some((r) => r.x0 < x1 && r.x1 > x0 && r.z0 < z1 && r.z1 > z0)) problems.push(`a road crosses ${b.id}`);
    const door = doors[i];
    const node = door && nodes[door.node];
    if (!door || !node) return;
    const onWall = Math.abs(Math.abs(door.x - b.x) - (door.outX ? b.width / 2 : 0)) < 1e-6 && Math.abs(Math.abs(door.z - b.z) - (door.outZ ? b.depth / 2 : 0)) < 1e-6;
    const distance = (node.x - door.x) * door.outX + (node.z - door.z) * door.outZ;
    const aside = Math.abs((node.x - door.x) * door.outZ) + Math.abs((node.z - door.z) * door.outX);
    if (!onWall || node.y !== b.y || distance < 1.5 || aside > 2e-3) problems.push(`the door of ${b.id} does not face its street`);
  });
  // A road lying lower than a platform must not run underneath it.
  for (const d of city.districts) {
    const cut = areas.some((r) => r.low < d.y - 1e-6 && r.kind !== 'ramp'
      && r.x0 < d.x + d.width / 2 - 0.01 && r.x1 > d.x - d.width / 2 + 0.01 && r.z0 < d.z + d.depth / 2 - 0.01 && r.z1 > d.z - d.depth / 2 + 0.01);
    if (cut) problems.push(`a road runs into the platform of ${d.id}`);
  }
  return problems;
}
