import type { ShapeId } from '@codeverse/shared';
import { Color } from 'three';

/** Fog, horizon and the far ground share one color, so the city fades into the sky. */
export const HORIZON = new Color('#0b1129');
export const ZENITH = new Color('#020309');

/** Routes of the selected building. Neither is close to a language color. */
export const INCOMING = '#4df3ff';
export const OUTGOING = '#ff4fc3';

/** Window grid per silhouette: cell width and height in world units, then the lit share of a cell. */
export const WINDOWS: Record<ShapeId, [number, number, number, number]> = {
  setback: [1.2, 1.5, 0.56, 0.58],
  slab: [2.6, 1.5, 0.86, 0.42], // long ribbon windows
  cylinder: [0.95, 2.3, 0.42, 0.74], // tall and narrow
  octagon: [1.0, 1.0, 0.5, 0.5], // small squares
  block: [1.8, 1.8, 0.5, 0.4],
};
