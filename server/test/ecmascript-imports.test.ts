import { expect, test } from 'vitest';
import { analyzeFiles, arrows, file } from './helpers.ts';

test('resolves relative imports, extensions and index files', async () => {
  const graph = await analyzeFiles({
    'src/main.ts': `import { a } from './a';
import b from './b.js';
import './styles.css';
import { c } from './c';
import d from '../lib/d.mjs';
import type { T } from './types';
export * from './e';
const f = await import('./f');
const g = require('./g');
import h from '.';
import logo from './logo.svg?react';
import data from './data.json';
import icon from '/icons/x.svg';`,
    'src/a.ts': 'export const a = 1;', 'src/b.ts': 'export default 1;', 'src/styles.css': 'a {}',
    'src/c/index.tsx': 'export const c = 1;', 'lib/d.mjs': 'export default 1;', 'src/types.d.ts': 'export type T = 1;',
    'src/e.jsx': 'export const e = 1;', 'src/f.ts': '', 'src/g.cjs': '', 'src/index.ts': '',
    'src/logo.svg': '<svg/>', 'src/data.json': '{}',
  });
  expect(arrows(graph)).toEqual([
    'src/main.ts -imports-> lib/d.mjs',
    ...['a.ts', 'b.ts', 'c/index.tsx', 'e.jsx', 'f.ts', 'g.cjs', 'index.ts', 'styles.css', 'types.d.ts'].map((f) => `src/main.ts -imports-> src/${f}`),
  ]);
  expect(graph.unresolved).toEqual([]);
});

test('"./x.js" means x.ts for TypeScript and x.js for JavaScript', async () => {
  const graph = await analyzeFiles({ 'a.ts': "import './x.js'", 'b.js': "import './x.js'", 'x.ts': '', 'x.js': '' });
  expect(arrows(graph)).toEqual(['a.ts -imports-> x.ts', 'b.js -imports-> x.js']);
});

test('never invents edges: missing, computed and skipped targets are reported', async () => {
  const graph = await analyzeFiles({
    'a.ts': "import './nope';\nimport(name);\nimport './b.gen';\nimport '../outside';",
    'b.gen.ts': 'export const x = 1;',
  });
  expect(graph.edges).toEqual([]);
  expect(graph.unresolved.map((u) => [u.line, u.specifier, u.reason])).toEqual([
    [1, './nope', 'not found'],
    [2, 'import(name)', 'computed at run time'],
    [3, './b.gen', 'target was skipped'],
    [4, '../outside', 'not found'],
  ]);
});

test('imports inside comments and strings are not imports', async () => {
  const graph = await analyzeFiles({ 'a.ts': "// import './b'\nconst s = \"import './b'\";", 'b.ts': '' });
  expect(graph.edges).toEqual([]);
});

test('external packages are listed on the file, never as nodes', async () => {
  const graph = await analyzeFiles({
    'a.ts': "import 'react/jsx-runtime';\nimport '@scope/pkg/deep';\nimport 'fs';\nimport 'node:path';\nimport 'https://esm.sh/x@1';",
  });
  expect(file(graph, 'a.ts').externals).toEqual(['@scope/pkg', 'esm.sh', 'node:fs', 'node:path', 'react']);
  expect(graph.nodes).toHaveLength(2);
});

test('tsconfig: comments, paths, baseUrl, extends and specificity', async () => {
  const graph = await analyzeFiles({
    'tsconfig.base.json': `{
      // "@/*" must survive comment removal
      "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], "@/ui/*": ["ui/*"], "~config": ["conf/main.ts"], }, },
    }`,
    'tsconfig.json': '{ "extends": "./tsconfig.base" }',
    'src/a.ts': "import '@/b';\nimport '@/ui/button';\nimport '~config';\nimport 'src/c';\nimport '@/gone';\nimport 'react';",
    'src/b.ts': '', 'src/c.ts': '', 'ui/button.tsx': '', 'conf/main.ts': '',
  });
  expect(arrows(graph)).toEqual(['conf/main.ts', 'src/b.ts', 'src/c.ts', 'ui/button.tsx'].map((f) => `src/a.ts -imports-> ${f}`));
  expect(graph.unresolved.map((u) => u.specifier)).toEqual(['@/gone']);
  expect(file(graph, 'src/a.ts').externals).toEqual(['react']);
});

test('tsconfig: paths in a referenced config, and the nearest config wins', async () => {
  const graph = await analyzeFiles({
    'web/tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
    'web/tsconfig.app.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
    'web/src/a.ts': "import '@/b';", 'web/src/b.ts': '',
    'admin/jsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./app/*"] } } }',
    'admin/app/a.js': "import '@/b';", 'admin/app/b.js': '',
  });
  expect(arrows(graph)).toEqual(['admin/app/a.js -imports-> admin/app/b.js', 'web/src/a.ts -imports-> web/src/b.ts']);
});

test('monorepo packages resolve to their source, INFERRED when package.json points at build output', async () => {
  const graph = await analyzeFiles({
    'packages/a/package.json': '{ "name": "@acme/a", "exports": { ".": "./src/main.ts", "./x/*": "./src/x/*.ts" } }',
    'packages/a/src/main.ts': '', 'packages/a/src/x/one.ts': '',
    'packages/b/package.json': '{ "name": "@acme/b", "main": "dist/index.js" }', 'packages/b/src/index.ts': '',
    'app/a.ts': "import '@acme/a';\nimport '@acme/a/x/one';\nimport '@acme/b';\nimport '@acme/other';",
  });
  expect(arrows(graph)).toEqual([
    'app/a.ts -imports-> packages/a/src/main.ts', 'app/a.ts -imports-> packages/a/src/x/one.ts',
    'app/a.ts -imports-> packages/b/src/index.ts ?',
  ]);
  expect(file(graph, 'app/a.ts').externals).toEqual(['@acme/other']);
});

test('extends and implements lead to the declaring file, through barrels and aliases', async () => {
  const graph = await analyzeFiles({
    'a.ts': `import { Base as B, type Shape } from './lib';
import * as lib from './lib';
import { Component } from 'react';
class Local {}
export class One extends B<string> implements Shape {}
class Two extends lib.Base {}
class Three extends Component {}
class Four extends Local {}
interface Five extends Shape {}`,
    'lib/index.ts': "export { default as Base } from './base';\nexport * from './shape';",
    'lib/base.ts': 'export default class Base {}', 'lib/shape.ts': 'export interface Shape {}',
    'b.js': "const { Base } = require('./c');\nclass X extends Base {}", 'c.js': 'class Base {}\nmodule.exports = { Base };',
  });
  expect(arrows(graph).filter((a) => !a.includes('imports'))).toEqual([
    'a.ts -extends-> lib/base.ts', 'a.ts -extends-> lib/shape.ts', 'a.ts -implements-> lib/shape.ts', 'b.js -extends-> c.js',
  ]);
  expect(graph.edges.find((e) => e.kind === 'extends' && e.target === 'lib/base.ts')?.occurrences).toEqual([
    { line: 5, status: 'CONFIRMED', detail: 'B' }, { line: 6, status: 'CONFIRMED', detail: 'lib.Base' },
  ]);
});

test('merges repeated imports into one edge with occurrences', async () => {
  const graph = await analyzeFiles({ 'a.ts': "import { x } from './b';\nimport type { y } from './b';\nimport('./b.ts');", 'b.ts': '' });
  expect(graph.edges).toEqual([{
    kind: 'imports', source: 'a.ts', target: 'b.ts', status: 'CONFIRMED', occurrences: [
      { line: 1, status: 'CONFIRMED', detail: './b' }, { line: 2, status: 'CONFIRMED', detail: './b' }, { line: 3, status: 'CONFIRMED', detail: './b.ts' },
    ],
  }]);
});

test('worker URLs are INFERRED references; asset URLs are ignored', async () => {
  const graph = await analyzeFiles({
    'a.js': "new Worker(new URL('./w.js', import.meta.url));\nnew URL('../public', import.meta.url);\nnew URL('./m.wasm', import.meta.url);", 'w.js': '',
  });
  expect(arrows(graph)).toEqual(['a.js -references-> w.js ?']);
  expect(graph.unresolved).toEqual([]);
});
