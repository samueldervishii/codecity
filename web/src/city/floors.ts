import type { FileNode } from '@codeverse/shared';

/** More floors than this cannot be told apart, so the smallest functions share one. */
export const MAX_FLOORS = 32;

export interface Floor {
  kind: 'ground' | 'function' | 'group';
  /** Bottom and top, from 0 at the street to 1 at the roof. */
  from: number;
  to: number;
  name: string;
  /** null when the file could not be measured. */
  complexity: number | null;
  /** Positions in file.functions. */
  functions: number[];
}

/**
 * The inside of a building, from the ground up: code outside functions, then the functions
 * in source order. Height follows complexity, except that no floor gets too thin to see.
 */
export function floorsOf(file: Pick<FileNode, 'functions' | 'metrics'>): Floor[] {
  const { functions } = file;
  const total = file.metrics.complexity;
  const inside = functions.reduce((sum, f) => sum + f.complexity, 0);
  const floors: Omit<Floor, 'from' | 'to'>[] = [
    { kind: 'ground', name: functions.length ? 'Code outside functions' : 'All code', complexity: total === null ? null : Math.max(0, total - inside), functions: [] },
  ];

  const own = ownFloors(functions.map((f) => f.complexity));
  functions.forEach((f, i) => {
    const below = floors.at(-1)!;
    if (own.has(i)) floors.push({ kind: 'function', name: f.name, complexity: f.complexity, functions: [i] });
    else if (below.kind === 'group') {
      below.functions.push(i);
      below.complexity! += f.complexity;
      below.name = `${below.functions.length} small functions`;
    } else floors.push({ kind: 'group', name: f.name, complexity: f.complexity, functions: [i] });
  });
  // A group of one is just a function.
  for (const floor of floors) if (floor.kind === 'group' && floor.functions.length === 1) floor.kind = 'function';

  const heights = share(floors.map((f) => f.complexity ?? 0));
  let from = 0;
  return floors.map((floor, i) => {
    const to = i === floors.length - 1 ? 1 : from + heights[i]!;
    const placed = { ...floor, from, to };
    from = to;
    return placed;
  });
}

/** Which functions get a floor of their own: the most complex ones, as many as fit with the groups between them. */
function ownFloors(complexities: number[]): Set<number> {
  const ranked = complexities.map((c, i) => ({ c, i })).sort((a, b) => b.c - a.c || a.i - b.i).map(({ i }) => i);
  for (let count = ranked.length; ; count--) {
    const own = new Set(ranked.slice(0, count));
    let floors = 1;
    complexities.forEach((_, i) => { if (own.has(i) || i === 0 || own.has(i - 1)) floors++; });
    if (floors <= MAX_FLOORS) return own;
  }
}

/** Splits 1 in proportion to the values, but gives nobody less than a quarter of an equal part. */
function share(values: number[]): number[] {
  const least = 0.25 / values.length;
  const small = new Set<number>();
  for (;;) {
    const rest = values.reduce((sum, v, i) => (small.has(i) ? sum : sum + v), 0);
    const room = 1 - small.size * least;
    const heights = values.map((v, i) => (small.has(i) || rest === 0 ? least : (v / rest) * room));
    const thin = heights.findIndex((h, i) => !small.has(i) && h < least);
    if (thin === -1) return heights;
    small.add(thin);
  }
}
