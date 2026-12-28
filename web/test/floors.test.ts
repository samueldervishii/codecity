import { expect, test } from 'vitest';
import { floorsOf, MAX_FLOORS } from '../src/city/floors.ts';
import { fitName } from '../src/city/floorNames.ts';
import type { Building } from '../src/city/layout.ts';
import { pickFloor, piecesOf } from '../src/scene/floorPieces.ts';

const file = (complexities: number[], total: number | null) => ({
  metrics: { loc: 10, functions: complexities.length, complexity: total },
  functions: complexities.map((complexity, i) => ({ name: `f${i}`, line: i + 1, complexity })),
});
const heights = (floors: ReturnType<typeof floorsOf>) => floors.map((f) => f.to - f.from);

test('floors follow the source order and their height follows complexity', () => {
  const floors = floorsOf(file([6, 2, 4], 16));
  expect(floors.map((f) => [f.name, f.kind, f.complexity])).toEqual([
    ['Code outside functions', 'ground', 4], ['f0', 'function', 6], ['f1', 'function', 2], ['f2', 'function', 4],
  ]);
  heights(floors).forEach((h, i) => expect(h).toBeCloseTo([4, 6, 2, 4][i]! / 16, 9));
  expect([floors[0]!.from, floors.at(-1)!.to]).toEqual([0, 1]);
});

test('a file without functions has only a ground floor, measured or not', () => {
  expect(floorsOf(file([], 7))).toEqual([{ kind: 'ground', name: 'All code', complexity: 7, functions: [], from: 0, to: 1 }]);
  expect(floorsOf(file([], null))[0]!.complexity).toBeNull();
});

test('too many functions: the smallest are grouped, nothing is lost, order stays', () => {
  const complexities = Array.from({ length: 500 }, (_, i) => (i % 40 === 0 ? 50 + i : 1 + (i % 3)));
  const floors = floorsOf(file(complexities, 20000));
  expect(floors.length).toBeLessThanOrEqual(MAX_FLOORS);
  expect(floors.flatMap((f) => f.functions)).toEqual(complexities.map((_, i) => i));
  // The 13 large ones stand alone. So may a small one that has no small neighbor.
  for (const f of floors) if (f.kind === 'group') for (const i of f.functions) expect(complexities[i]).toBeLessThan(50);
  for (const f of floors) if (f.kind === 'group') expect(f.complexity).toBe(f.functions.reduce((sum, i) => sum + complexities[i]!, 0));
});

test('no floor is too thin to see, not even one without decisions', () => {
  const floors = floorsOf(file([400, 1, 1], 402));
  expect(floors[0]!.complexity).toBe(0);
  for (const h of heights(floors)) expect(h).toBeGreaterThanOrEqual(0.25 / 4 - 1e-9);
  expect(floors.at(-1)!.to).toBe(1);
});

test('the pointer finds the floor it is on, in every tier', () => {
  const building = { x: 5, y: 2, z: 5, width: 10, depth: 10, height: 20 } as Building;
  const floors = floorsOf(file([6, 2, 4], 16));
  const pieces = piecesOf(floors, 'setback');
  expect(pieces.reduce((sum, p) => sum + p.to - p.from, 0)).toBeCloseTo(1, 9);
  floors.forEach((floor, i) => {
    const y = 2 + ((floor.from + floor.to) / 2) * 20;
    expect(pickFloor(building, pieces, { x: 5, y, z: 50 }, { x: 0, y: 0, z: -1 })).toBe(i);
  });
  expect(pickFloor(building, pieces, { x: 50, y: 5, z: 50 }, { x: 0, y: 0, z: -1 })).toBe(-1);
});

test('a floor shows as much of its name as fits', () => {
  const measure = (text: string) => text.length * 7;
  expect(fitName('Shop.sellEverything', 200, 20, measure)).toBe('Shop.sellEverything');
  expect(fitName('Shop.sellEverything', 100, 20, measure)).toBe('sellEverything');
  expect(fitName('Shop.sellEverything', 60, 20, measure)).toBe('sellEve…');
  expect(fitName('Shop.sellEverything', 30, 20, measure)).toBeNull();
  expect(fitName('Shop.sellEverything', 200, 10, measure)).toBeNull();
});
