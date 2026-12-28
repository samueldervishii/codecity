export interface Rect { x: number; z: number; width: number; depth: number }

export const inset = (rect: Rect, by: number): Rect =>
  ({ x: rect.x + by, z: rect.z + by, width: rect.width - 2 * by, depth: rect.depth - 2 * by });

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): splits a rectangle into cells
 * with areas proportional to the weights, keeping them close to square.
 * Weights must be sorted from large to small. Cells come back in the same order.
 */
export function squarify(weights: number[], area: Rect): Rect[] {
  const cells: Rect[] = [];
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0 || area.width <= 0 || area.depth <= 0) return weights.map(() => ({ ...area, width: 0, depth: 0 }));
  const unit = (area.width * area.depth) / total;
  let free = { ...area };
  let start = 0;
  while (start < weights.length) {
    const side = Math.min(free.width, free.depth);
    let end = start;
    let sum = 0;
    let worst = Infinity;
    while (end < weights.length) {
      const next = sum + (weights[end] as number) * unit;
      // The largest and the smallest cell of the row are the least square ones.
      const ratio = Math.max(
        (side * side * (weights[start] as number) * unit) / (next * next),
        (next * next) / (side * side * (weights[end] as number) * unit),
      );
      if (ratio > worst) break;
      worst = ratio;
      sum = next;
      end++;
    }
    const thickness = sum / side;
    const alongZ = free.width >= free.depth; // stack the row against the shorter side
    let offset = 0;
    for (; start < end; start++) {
      const length = ((weights[start] as number) * unit) / thickness;
      cells.push(alongZ
        ? { x: free.x, z: free.z + offset, width: thickness, depth: length }
        : { x: free.x + offset, z: free.z, width: length, depth: thickness });
      offset += length;
    }
    free = alongZ
      ? { ...free, x: free.x + thickness, width: free.width - thickness }
      : { ...free, z: free.z + thickness, depth: free.depth - thickness };
  }
  return cells;
}
