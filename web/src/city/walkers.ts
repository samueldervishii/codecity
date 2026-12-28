import type { Eye, Traffic } from './driving.ts';
import { hash } from './layout.ts';
import type { Arm } from './lanes.ts';
import { lightAt, type Signal, signalOf } from './signals.ts';

export const WALKERS_PER_CROSSING = 5;
/** Middle of the zebra crossing, measured from the edge of the road being met. */
export const ZEBRA_AT = 0.36;
export const ZEBRA_WIDTH = 0.52;
/** Where people wait, measured from the curb. */
const CURB = 0.3;
const SPEED = 0.95;
/** Nobody can be seen from farther away, so nobody starts to cross. */
const VISIBLE = 95;

interface Walker {
  signal: Signal;
  node: Eye;
  /** The road they want to cross, and on which side of it they are. */
  arm: Arm; side: 1 | -1;
  /** All roads into the crossing. */
  arms: readonly Arm[];
  /** How far across, or -1 while waiting. */
  across: number;
  wait: number;
  /** Fixed offset, so that people do not stand inside each other. */
  aside: number; back: number;
  look: number;
  turns: number;
}

/** People at crossings with lights. They step onto the road only when it is red and empty, with time to reach the other side. */
export class Walkers {
  readonly count: number;
  readonly walkers: readonly Readonly<Walker>[];
  readonly #walkers: Walker[] = [];
  readonly #traffic: Traffic;

  constructor(traffic: Traffic) {
    this.#traffic = traffic;
    traffic.streets.crossings.forEach((crossing, index) => {
      if (!crossing.lit) return;
      const node = traffic.streets.network.nodes[crossing.nodes[0]!]!;
      for (let i = 0; i < WALKERS_PER_CROSSING; i++) {
        const seed = hash(`walker${index}.${i}`);
        this.#walkers.push({
          signal: signalOf(crossing, index), node, arms: crossing.arms, arm: crossing.arms[seed % crossing.arms.length]!, side: seed & 64 ? 1 : -1,
          across: -1, wait: traffic.time + ((seed >>> 8) % 80) / 10, aside: (i / (WALKERS_PER_CROSSING - 1) - 0.5) * 0.36, back: ((i * 2) % 5) * 0.055, look: ((seed & 0xffff) / 0xffff + i * 0.618034) % 1, turns: 0,
        });
      }
    });
    this.walkers = this.#walkers;
    this.count = this.#walkers.length;
  }

  step(delta: number, eye?: Eye): void {
    const { time } = this.#traffic;
    for (const w of this.#walkers) {
      const width = 2 * (w.arm.half + CURB);
      if (w.across >= 0) {
        w.across += SPEED * delta;
        if (w.across < width) continue;
        this.#traffic.walk(w.arm, -1);
        w.side = w.side === 1 ? -1 : 1;
        w.across = -1;
        w.turns++;
        const next = hash(`${w.look}.${w.turns}`);
        w.wait = time + 4 + (next % 200) / 10;
        if (next & 256) turnCorner(w);
        continue;
      }
      if (time < w.wait) continue;
      if (eye && Math.hypot(w.node.x - eye.x, w.node.y - eye.y, w.node.z - eye.z) > VISIBLE) continue;
      const { light, left } = lightAt(w.signal, Math.abs(w.arm.dx) > 0.5, time);
      if (light !== 'red' || left < width / SPEED + 0.4 || !this.#traffic.isFree(w.arm)) continue;
      this.#traffic.walk(w.arm, 1);
      w.across = 0;
    }
  }

  /** Writes x, y, z, the direction looked at (dx, dz), and whether the person walks. */
  locate(index: number, out: Float32Array | number[], offset = 0): void {
    const w = this.#walkers[index]!;
    const { dx, dz, half, meets } = w.arm;
    const edge = half + CURB + (w.across < 0 ? w.back : 0);
    const across = w.side * (edge - Math.max(0, w.across));
    const along = meets + ZEBRA_AT + w.aside;
    out[offset] = w.node.x + dx * along - dz * across;
    out[offset + 1] = w.node.y;
    out[offset + 2] = w.node.z + dz * along + dx * across;
    out[offset + 3] = dz * w.side;
    out[offset + 4] = -dx * w.side;
    out[offset + 5] = w.across < 0 ? 0 : 1;
  }
}

/** The zebra of the next road starts at the same corner. */
function turnCorner(w: Walker): void {
  const [x, z] = [-w.arm.dz * w.side, w.arm.dx * w.side]; // from the crossing toward this corner, along the other road
  const next = w.arms.find((arm) => arm.dx * x + arm.dz * z > 0.9);
  if (!next) return;
  w.side = -next.dz * w.arm.dx + next.dx * w.arm.dz > 0 ? 1 : -1;
  w.arm = next;
}
