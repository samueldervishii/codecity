import type { Crossing } from './lanes.ts';

export type Light = 'green' | 'yellow' | 'red';

/** Seconds of green per cycle, shared by the two directions. */
const GREEN = 13;
export const YELLOW = 1.1;
/** Both directions wait, so that the crossing empties. */
export const ALL_RED = 0.9;

/** Timing of the lights at one crossing. */
export interface Signal { greenX: number; greenZ: number; cycle: number; offset: number }

/** Busier directions get longer greens. Offsets follow the golden ratio, so neighbors never switch together. */
export function signalOf(crossing: Pick<Crossing, 'loadX' | 'loadZ'>, index: number): Signal {
  const share = Math.min(0.7, Math.max(0.3, crossing.loadX / (crossing.loadX + crossing.loadZ || 1)));
  const cycle = GREEN + 2 * (YELLOW + ALL_RED);
  return { greenX: GREEN * share, greenZ: GREEN * (1 - share), cycle, offset: ((index * 0.618034) % 1) * cycle };
}

/** The light for traffic along x or along z, and the seconds until it changes. */
export function lightAt(signal: Signal, alongX: boolean, time: number): { light: Light; left: number } {
  const green = alongX ? signal.greenX : signal.greenZ;
  const start = alongX ? 0 : signal.greenX + YELLOW + ALL_RED;
  const at = (((time + signal.offset - start) % signal.cycle) + signal.cycle) % signal.cycle;
  if (at < green) return { light: 'green', left: green - at };
  if (at < green + YELLOW) return { light: 'yellow', left: green + YELLOW - at };
  return { light: 'red', left: signal.cycle - at };
}
