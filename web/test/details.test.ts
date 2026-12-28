import type { Edge } from '@codeverse/shared';
import { expect, test } from 'vitest';
import { frameBuilding } from '../src/city/framing.ts';
import type { Building } from '../src/city/layout.ts';
import { pick } from '../src/city/pick.ts';
import { detailsOf, githubUrl } from '../src/panel/fileDetails.ts';

const edge = (source: string, target: string, more: Partial<Edge> = {}): Edge =>
  ({ kind: 'imports', source, target, status: 'CONFIRMED', occurrences: [{ line: 1, status: 'CONFIRMED', detail: './x' }], ...more });

test('details list both directions, one row per file, and explain guesses', () => {
  const guess = { status: 'INFERRED' as const, occurrences: [{ line: 6, status: 'INFERRED' as const, detail: 'one of 2 variants' }] };
  const data = detailsOf({
    nodes: [{ kind: 'file', id: 'src/a.ts' } as never],
    edges: [
      edge('src/a.ts', 'lib/b.ts', { kind: 'extends', occurrences: [{ line: 9, status: 'CONFIRMED' }] }), edge('src/a.ts', 'lib/b.ts'),
      edge('src/a.ts', 'web/p.js', guess), edge('root.ts', 'src/a.ts'), edge('root.ts', 'lib/b.ts'),
    ],
  }, 'src/a.ts');
  expect(data.imports).toEqual([
    { id: 'lib/b.ts', name: 'b.ts', folder: 'lib', kinds: ['imports', 'extends'], line: 1, inferred: null },
    { id: 'web/p.js', name: 'p.js', folder: 'web', kinds: ['imports'], line: 6, inferred: ['one of 2 variants'] },
  ]);
  expect(data.usedBy).toEqual([{ id: 'root.ts', name: 'root.ts', folder: '', kinds: ['imports'], line: 1, inferred: null }]);
});

test('GitHub links name the commit and escape paths', () => {
  const repo = { owner: 'a', name: 'b', url: 'https://github.com/a/b', commit: 'c0ffee' };
  expect(githubUrl(repo, 'app/[id]/x #1.ts', 7)).toBe('https://github.com/a/b/blob/c0ffee/app/%5Bid%5D/x%20%231.ts#L7');
  expect(githubUrl({ ...repo, url: '' }, 'x.ts')).toBeNull();
});

test('the camera looks at a building from a side where nothing is in the way', () => {
  const box = (x: number, z: number, height: number) => ({ x, y: 0, z, width: 8, depth: 8, height }) as Building;
  // A low building behind a tall wall, seen from +z at first.
  const city = [box(0, 0, 6), box(0, 12, 60), box(-9, 12, 60), box(9, 12, 60)];
  const { position: [x, y, z] } = frameBuilding(city, 0, 45, 1.5, 0);
  expect(pick(city, { x, y, z }, { x: -x, y: 3 - y, z: -z })).toBe(0);
  const free = frameBuilding([city[0]!], 0, 45, 1.5, 0.3);
  expect(Math.atan2(free.position[0] - free.target[0], free.position[2] - free.target[2])).toBeCloseTo(0.3, 1); // nothing in the way: keeps the direction
});
