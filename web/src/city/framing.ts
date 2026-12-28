import type { Building, CityLayout } from './layout.ts';
import { pick } from './pick.ts';

type Vec = [number, number, number];
export interface View { position: Vec; target: Vec }

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec, b: Vec, by: number): Vec => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];

/** Camera position from which the ground and every building fit the screen, seen from a corner and above. */
export function frameCity(
  city: Pick<CityLayout, 'width' | 'depth' | 'buildings'>, fovDegrees: number, aspect: number,
  yaw = 0.4, pitch = 0.52, margin = 1.06,
): View {
  const back: Vec = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const right: Vec = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: Vec = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)];
  const tanY = Math.tan((fovDegrees * Math.PI) / 360) / margin;
  const tanX = tanY * aspect;
  const corners: Vec[] = [];
  const box = (x: number, z: number, width: number, depth: number, y: number) => {
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) corners.push([x + sx * width, y, z + sz * depth]);
  };
  box(0, 0, city.width, city.depth, 0);
  for (const b of city.buildings) box(b.x, b.z, b.width, b.depth, b.y + b.height);
  let target: Vec = [0, 0, 0];
  let distance = 0;
  // Perspective makes the near half look bigger, so nudge the target until opposite margins match.
  for (let i = 0; i < 12; i++) {
    distance = 0;
    for (const corner of corners) {
      const p = add(corner, target, -1);
      distance = Math.max(distance, dot(p, back) + Math.max(Math.abs(dot(p, right)) / tanX, Math.abs(dot(p, up)) / tanY));
    }
    let [top, bottom, east, west] = [-Infinity, Infinity, -Infinity, Infinity];
    for (const corner of corners) {
      const p = add(corner, target, -1);
      const away = distance - dot(p, back);
      top = Math.max(top, dot(p, up) / away);
      bottom = Math.min(bottom, dot(p, up) / away);
      east = Math.max(east, dot(p, right) / away);
      west = Math.min(west, dot(p, right) / away);
    }
    if (i < 11) target = add(add(target, up, ((top + bottom) / 2) * distance * 0.8), right, ((east + west) / 2) * distance * 0.8);
  }
  return { target, position: add(target, back, distance) };
}

const PITCHES = [0.42, 0.62, 0.85, 1.1];
const TURNS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map((step) => (step * Math.PI) / 6);

/**
 * Camera position for one building. Tries several directions, starting from the current
 * one (`yaw`), and takes the one where the fewest other buildings are in the way.
 */
export function frameBuilding(buildings: readonly Building[], index: number, fovDegrees: number, aspect: number, yaw: number): View {
  const b = buildings[index]!;
  const alone = { width: b.width + 5, depth: b.depth + 5, buildings: [{ ...b, x: 0, y: 0, z: 0 }] };
  let best: View | null = null;
  let least = Infinity;
  for (const [steps, pitch] of PITCHES.entries()) {
    for (const turn of TURNS) {
      const angle = yaw + turn;
      const cost = 0.12 * steps + 0.1 * Math.abs(turn);
      if (cost >= least) continue;
      const view = frameCity(alone, fovDegrees, aspect, angle, pitch, 1.2);
      const position = add(view.position, [b.x, b.y, b.z], 1);
      const total = cost + 4 * hiddenShare(buildings, index, position, angle);
      if (total >= least) continue;
      least = total;
      best = { position, target: add(view.target, [b.x, b.y, b.z], 1) };
    }
  }
  return best!;
}

/** Share of a building, 0 to 1, that others hide from a position. */
function hiddenShare(buildings: readonly Building[], index: number, from: Vec, yaw: number): number {
  const b = buildings[index]!;
  let hidden = 0;
  for (const up of [0.08, 0.5, 0.95]) {
    for (const side of [-0.4, 0, 0.4]) {
      const point: Vec = [b.x + Math.cos(yaw) * side * b.width, b.y + up * b.height, b.z - Math.sin(yaw) * side * b.depth];
      const [x, y, z] = add(point, from, -1);
      if (pick(buildings, { x: from[0], y: from[1], z: from[2] }, { x, y, z }) !== index) hidden++;
    }
  }
  return hidden / 9;
}
