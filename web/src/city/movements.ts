import { type Arm, CAR_LENGTH, CAR_WIDTH } from './lanes.ts';
import { headingAt, type LanePath, pointAt } from './routes.ts';

/** Kept free around cars in a crossing. */
export const MARGIN = 0.09;
const STEP = 0.2;

export interface Pose { x: number; z: number; dx: number; dz: number }

/** One way through a crossing, from one lane to another. */
export interface Movement {
  fromLane: number; toLane: number;
  fromArm: Arm; toArm: Arm;
  /** The path of a trip that goes this way, and where on it the crossing starts. */
  path: LanePath; from: number;
  length: number;
  turns: boolean;
  /** Places of a car along the way, evenly spaced. */
  poses: Pose[];
  /** The same for the last bit of the lane before it, where cars only go with permission. */
  lead: Pose[];
  /** Answers of clearedAt, by the other movement. */
  cleared: Map<Movement, number>;
}

export function poseAt(path: LanePath, distance: number): Pose {
  const [x, , z] = pointAt(path, distance);
  return { x, z, ...headingAt(path, distance) };
}

export function movement(path: LanePath, from: number, to: number, ends: Pick<Movement, 'fromLane' | 'toLane' | 'fromArm' | 'toArm'>): Movement {
  const steps = Math.max(1, Math.ceil((to - from) / STEP));
  const poses = Array.from({ length: steps + 1 }, (_, i) => poseAt(path, from + ((to - from) * i) / steps));
  const turns = poses.some((p) => p.dx * poses[0]!.dx + p.dz * poses[0]!.dz < 0.7);
  return { ...ends, path, from, length: to - from, turns, poses, lead: [], cleared: new Map() };
}

/** Whether two cars, given by middle and direction, touch. `scale` shrinks a car. */
export function carsTouch(a: Pose, b: Pose, margin = 0, scaleA = 1, scaleB = 1): boolean {
  const [x, z] = [b.x - a.x, b.z - a.z];
  const [la, wa, lb, wb] = [(CAR_LENGTH * scaleA + margin) / 2, (CAR_WIDTH * scaleA + margin) / 2, (CAR_LENGTH * scaleB + margin) / 2, (CAR_WIDTH * scaleB + margin) / 2];
  if (x * x + z * z > (Math.hypot(la, wa) + Math.hypot(lb, wb)) ** 2) return false;
  const along = Math.abs(a.dx * b.dx + a.dz * b.dz);
  const across = Math.abs(a.dx * b.dz - a.dz * b.dx);
  // Two rectangles are apart if a line along one of their sides separates them.
  return Math.abs(x * a.dx + z * a.dz) < la + lb * along + wb * across
    && Math.abs(x * a.dz - z * a.dx) < wa + lb * across + wb * along
    && Math.abs(x * b.dx + z * b.dz) < lb + la * along + wa * across
    && Math.abs(x * b.dz - z * b.dx) < wb + la * across + wa * along;
}

/** How far a car on `a` must have come before a car may start on `b`. -Infinity if they never meet. */
export function clearedAt(a: Movement, b: Movement): number {
  let at = a.cleared.get(b);
  if (at === undefined) {
    let last = a.poses.length - 1;
    const others = [...b.lead, ...b.poses];
    const touches = (pose: Pose) => others.some((other) => carsTouch(pose, other, MARGIN * 2));
    while (last >= 0 && !touches(a.poses[last]!)) last--;
    at = last < 0 ? (a.lead.some(touches) ? 0 : -Infinity) : ((last + 1) / (a.poses.length - 1)) * a.length;
    a.cleared.set(b, at);
  }
  return at;
}
