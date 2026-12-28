import type { CityLayout } from './layout.ts';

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
