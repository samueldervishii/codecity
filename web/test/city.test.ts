import type { CityGraph, FileNode } from '@codeverse/shared';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { frameCity } from '../src/city/framing.ts';
import { chooseLabels, type LabelCandidate } from '../src/city/labels.ts';
import { type Building, type CityLayout, hash, heightFor, layoutCity, MIN_SIDE, sideFor } from '../src/city/layout.ts';
import { pick } from '../src/city/pick.ts';
import { syntheticGraph } from '../src/city/synthetic.ts';
import { squarify } from '../src/city/treemap.ts';
import { layoutProblems } from './layoutProblems.ts';

const fileNode = (id: string, loc: number | null, complexity: number | null, warning: string | null = null): FileNode => ({
  kind: 'file', id, name: path.basename(id), parent: path.dirname(id), language: 'typescript', metrics: { loc, functions: 0, complexity },
  classes: [], functions: [], routes: [], httpCalls: [], externals: [], warning,
});
function graphOf(files: FileNode[]): Pick<CityGraph, 'nodes'> {
  const folders = new Set(['.']);
  for (const f of files) for (let at = f.parent; at !== '.'; at = path.dirname(at)) folders.add(at);
  return { nodes: [...[...folders].map((id) => ({ kind: 'folder' as const, id, name: path.basename(id), parent: id === '.' ? null : path.dirname(id) })), ...files] };
}
const building = (city: CityLayout, id: string) => city.buildings.find((b) => b.id === id) as Building;

test('synthetic city: nothing overlaps, leaves its district or loses its gap', () => {
  const graph = syntheticGraph();
  const city = layoutCity(graph);
  expect(city.buildings).toHaveLength(3000);
  expect(layoutProblems(graph, city)).toEqual([]);
});

test('awkward inputs still give valid cities', () => {
  const cases = [
    graphOf([]), graphOf([fileNode('a.ts', 1, 0)]), graphOf([fileNode('a.ts', null, null), fileNode('b.ts', 40_000, 9000)]),
    graphOf([fileNode('huge.ts', 60_000, 1), ...Array.from({ length: 60 }, (_, i) => fileNode(`d/e/t${i}.ts`, 1, 0))]),
    graphOf(Array.from({ length: 40 }, (_, i) => fileNode(`${'n/'.repeat(i % 12 + 1)}f${i}.ts`, i * 7, i))),
  ];
  for (const graph of cases) expect(layoutProblems(graph, layoutCity(graph))).toEqual([]);
});

test('same graph gives the same city, whatever the node order', () => {
  const graph = syntheticGraph(800);
  const layout = hash(JSON.stringify(layoutCity(graph)));
  expect(hash(JSON.stringify(layoutCity(structuredClone(graph))))).toBe(layout);
  expect(hash(JSON.stringify(layoutCity({ nodes: [...graph.nodes].reverse() })))).toBe(layout);
});

test('footprint follows LOC and height follows complexity, with minimums', () => {
  expect(sideFor(null)).toBe(MIN_SIDE);
  const heights = [null, 0, 1, 10, 50, 148, 250, 2000].map(heightFor);
  expect(heights).toEqual([...heights].sort((a, b) => a - b));
  expect(heightFor(0)).toBeGreaterThan(2);
  // 148 stands out next to a typical 10, but does not dwarf it as the raw 15:1 ratio would.
  expect(heightFor(148) / heightFor(10)).toBeGreaterThan(2.5);
  expect(heightFor(148) / heightFor(10)).toBeLessThan(4.5);
  const city = layoutCity(graphOf([fileNode('a/x.ts', 300, 5), fileNode('b/c/y.ts', 300, 5), fileNode('b/z.ts', 900, 5)]));
  const area = (id: string) => building(city, id).width * building(city, id).depth;
  expect(area('a/x.ts') / area('b/c/y.ts')).toBeCloseTo(1, 0.9);
  expect(area('b/z.ts')).toBeGreaterThan(area('a/x.ts') * 1.5);
});

test('one tiny file among huge ones does not blow up the city', () => {
  const huge = Array.from({ length: 5 }, (_, i) => fileNode(`h${i}.ts`, 20_000, 10));
  const without = layoutCity(graphOf(huge));
  expect(layoutCity(graphOf([...huge, fileNode('tiny.ts', 1, 0)])).width).toBeLessThan(without.width * 1.25);
});

test('platforms rise with depth, and folder chains merge into one district', () => {
  const city = layoutCity(graphOf([fileNode('a.ts', 9, 1), fileNode('src/main/java/A.ts', 9, 1), fileNode('src/main/java/x/B.ts', 9, 1)]));
  expect(city.districts.map((d) => [d.name, d.level])).toEqual([['.', 1], ['src/main/java', 2], ['x', 3]]);
  expect(building(city, 'a.ts').y).toBeLessThan(building(city, 'src/main/java/A.ts').y);
  expect(building(city, 'src/main/java/A.ts').y).toBeLessThan(building(city, 'src/main/java/x/B.ts').y);
});

test('unmeasured files are unlit; only partly parsed ones get a warning light', () => {
  const city = layoutCity(graphOf([fileNode('ok.ts', 5, 1), fileNode('partly.ts', 5, 1, 'partly parsed'), fileNode('gray.go', 5, null), fileNode('failed.ts', 5, null, 'binary')]));
  expect(city.buildings.map((b) => [b.id, b.lit, b.warning]).sort()).toEqual([
    ['failed.ts', false, false], ['gray.go', false, false], ['ok.ts', true, false], ['partly.ts', true, true],
  ]);
});

test('squarify fills the area in proportion', () => {
  const cells = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, z: 0, width: 6, depth: 4 });
  expect(cells.map((c) => +(c.width * c.depth).toFixed(6))).toEqual([6, 6, 4, 3, 2, 2, 1]);
});

test('the framed view contains the whole city at any window shape', () => {
  const city = { width: 300, depth: 300, buildings: [{ x: -140, z: -140, width: 20, depth: 20, y: 0, height: 120 } as Building] };
  for (const aspect of [0.5, 1, 1.78, 3]) {
    const { position, target } = frameCity(city, 45, aspect);
    const sub = (a: number[], b: number[]) => a.map((v, i) => v - (b[i] as number));
    const unit = (a: number[]) => a.map((v) => v / Math.hypot(...a));
    const cross = (a: any, b: any) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * (b[i] as number), 0);
    const forward = unit(sub(target, position));
    const right = unit(cross(forward, [0, 1, 0]));
    const tan = Math.tan((45 * Math.PI) / 360);
    const points = [[-150, 0, -150], [-150, 0, 150], [150, 0, -150], [150, 0, 150], [-150, 120, -150], [-130, 120, -130]];
    const across: number[] = [];
    for (const point of points) {
      const p = sub(point, position);
      across.push(dot(p, right) / dot(p, forward));
      expect(Math.abs(dot(p, right) / dot(p, forward) / tan / aspect)).toBeLessThanOrEqual(1);
      expect(Math.abs(dot(p, cross(right, forward)) / dot(p, forward) / tan)).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...across) + Math.min(...across)).toBeCloseTo(0, 2); // same margin left and right
  }
});

test('a district with one or two files is no larger than they need', () => {
  const big = Array.from({ length: 24 }, (_, i) => fileNode(`src/f${i}.ts`, 80 + i * 40, 5));
  const city = layoutCity(graphOf([...big, fileNode('scripts/one.ts', 60, 3), fileNode('web/a.ts', 200, 3), fileNode('web/b.ts', 20, 3)]));
  for (const [name, files] of [['scripts', ['scripts/one.ts']], ['web', ['web/a.ts', 'web/b.ts']]] as const) {
    const district = city.districts.find((d) => d.name === name)!;
    const inside = files.map((id) => building(city, id));
    const sides = [inside.reduce((sum, b) => sum + b.width + 3.2, 0), inside.reduce((sum, b) => sum + b.depth + 3.2, 0)];
    expect(Math.min(district.width - 4.8 - sides[0]!, district.depth - 4.8 - sides[1]!)).toBeLessThan(1e-6);
    expect(district.width * district.depth).toBeLessThan(inside.length * 400);
  }
});

test('picks the first building along the ray', () => {
  const box = (x: number, height = 10) => ({ x, y: 0, z: 0, width: 4, depth: 4, height }) as Building;
  const row = [box(20), box(0), box(10, 3)];
  expect(pick(row, { x: -50, y: 5, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(1);
  expect(pick(row, { x: 5, y: 5, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(0); // flies over the low one
  expect(pick(row, { x: 10, y: 50, z: 0 }, { x: 0, y: -1, z: 0 })).toBe(2);
  expect(pick(row, { x: 0, y: 50, z: 9 }, { x: 0, y: -1, z: 0 })).toBe(-1);
  expect(pick(row, { x: 50, y: 5, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(-1); // behind
});

test('labels: big districts first, no overlaps, subfolders when close', () => {
  const at = (id: string, x: number, y: number, span: number): LabelCandidate => ({ id, main: id !== 'child', x, y, width: 80, height: 20, spanX: span, spanY: span });
  const screen = { width: 1000, height: 800 };
  expect([...chooseLabels([at('child', 510, 400, 200), at('parent', 500, 400, 500), at('far', 100, 100, 300), at('tiny', 800, 700, 40)], new Set(), screen)]).toEqual(['parent', 'far']);
  expect([...chooseLabels([at('child', 510, 400, 400), at('parent', 500, 400, 1400)], new Set(), screen)]).toEqual(['child']);
  // Seen from far away, a subfolder stays quiet even where its label would fit.
  expect(chooseLabels([at('child', 510, 400, 110)], new Set(), screen).size).toBe(0);
  expect(chooseLabels([at('a', 100, 100, 300)], new Set(), screen, [{ left: 0, top: 0, right: 200, bottom: 200 }]).size).toBe(0);
});

test('city/ is pure: it imports nothing but itself and the shared types', () => {
  const folder = path.resolve(import.meta.dirname, '../src/city');
  for (const file of readdirSync(folder)) {
    for (const [, specifier] of readFileSync(path.join(folder, file), 'utf8').matchAll(/from '([^']+)'/g)) {
      expect(specifier, file).toMatch(/^(\.\/|@codeverse\/shared$)/);
    }
  }
});
