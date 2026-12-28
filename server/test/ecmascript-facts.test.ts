import { beforeAll, expect, test } from 'vitest';
import { javascriptAdapter } from '../src/adapters/javascript/index.ts';
import type { FileFacts } from '../src/adapters/types.ts';
import { typescriptAdapter } from '../src/adapters/typescript/index.ts';
import { analyzeFiles, file } from './helpers.ts';

beforeAll(async () => { await Promise.all([typescriptAdapter.init(), javascriptAdapter.init()]); });
const ts = (text: string, path = 'a.ts'): FileFacts => typescriptAdapter.parse({ path, text }, 5000);
const js = (text: string): FileFacts => javascriptAdapter.parse({ path: 'a.js', text }, 5000);
const routes = (facts: FileFacts) => facts.routes.map((r) => `${r.method} ${r.path}`);
const calls = (facts: FileFacts) => facts.httpCalls.map((c) => `${c.method} ${c.url}`);

test('functions, classes and complexity', () => {
  const facts = ts(`
export function plain(a: number) { if (a > 1 && a < 5) return a ? 1 : 2; for (const x of []) {} return a ?? 0; }
const arrow = () => { switch (1 as number) { case 1: break; case 2: break; default: } };
class Shop { sell = () => 1; open() { try {} catch {} } }
export default () => [1].map((x) => x || 1);
const api = { list: () => 1, save() {} };
const Row = memo(() => null);
if (arrow) plain(1);
abstract class Base {} interface Shape {} enum Color { Red }`);
  expect(facts.functions.map((f) => [f.name, f.line, f.complexity])).toEqual([
    ['plain', 2, 6], ['arrow', 3, 3], ['Shop.sell', 4, 1], ['Shop.open', 4, 2], ['default', 5, 2],
    ['api.list', 6, 1], ['api.save', 6, 1], ['Row', 7, 1],
  ]);
  expect(facts.complexity).toBe(17 + 1);
  expect(facts.classes.map((c) => `${c.kind} ${c.name}`)).toEqual(['class Shop', 'class Base', 'interface Shape', 'enum Color']);
});

test('parses TSX and type casts with the right grammar', () => {
  expect(ts('export const A = () => <p>{1}</p>;', 'a.tsx').syntaxErrors).toBe(0);
  expect(ts('const a = <string>b;').syntaxErrors).toBe(0);
});

test('fetch and axios calls', () => {
  expect(calls(ts(`
import axios from 'axios';
const BASE = '/api';
const http = axios.create({ baseURL: '/v1' });
fetch('/a'); fetch(\`\${BASE}/items/\${item.id}?q=1\`, { method: 'post' }); fetch(url, options); window.fetch('/w', { ...o });
axios.get('/b'); axios('/c', { method: 'PUT' }); axios({ url: '/d', method: 'delete' });
http.patch('/e/' + id); http.request({ url: '/f' });
function load(id: string) { const url = \`/local/\${id}\`; return fetch(url); }
const map = new Map(); map.get('/not-http');
fetch(new URL('/exec', options.url)); fetch(new URL('/v1/x', 'https://api.acme.com'));`))).toEqual([
    'GET /a', 'POST /api/items/{item.id}?q=1', 'null {url}', 'null /w', 'GET /b', 'PUT /c', 'DELETE /d',
    'PATCH /v1/e/{id}', 'GET /v1/f', 'GET /local/{id}', 'GET {options.url}/exec', 'GET https://api.acme.com/v1/x',
  ]);
});

test('calls through an imported name count only if it is an HTTP client', async () => {
  const graph = await analyzeFiles({
    'api.ts': "import axios from 'axios';\nexport default axios.create({ baseURL: '/api' });\nexport const other = axios.create();",
    'cache.ts': 'export default new Map();', 'index.ts': "export { default as api } from './api';",
    'page.ts': "import { api } from './index';\nimport cache from './cache';\nimport { other } from './api';\napi.get('/users');\ncache.get('/users');\nother.delete('/x');",
  });
  expect(file(graph, 'page.ts').httpCalls).toEqual([
    { method: 'GET', url: '/api/users', line: 4, target: null }, { method: 'DELETE', url: '/x', line: 6, target: null },
  ]);
});

test('Express and Fastify routes and mounts', () => {
  const facts = js(`
const express = require('express');
const app = express();
const users = express.Router();
app.get('/', home);
app.get('setting');
app.use('/users', auth, users);
app.use('/posts', require('./posts'));
users.route('/:id').get(show).delete(remove);
const plugin = async (fastify) => { fastify.route({ method: ['GET', 'HEAD'], url: '/ping', handler }); };
app.register(async (scope) => { scope.post('/in', handler); }, { prefix: '/v2' });
scope.post('/out', handler);
app.all(/regex/, handler);
const m = new Map(); m.get('/x', 1);`);
  expect(routes(facts).sort()).toEqual(['DELETE /:id', 'GET /', 'GET /:id', 'GET /ping', 'HEAD /ping', 'POST /v2/in']);
  expect(facts.mounts.map((m) => [m.router, m.prefix, m.child])).toEqual([
    ['app', '/users', { local: 'auth' }], ['app', '/users', { local: 'users' }], ['app', '/posts', { specifier: './posts' }],
  ]);
  expect(facts.httpCalls).toEqual([]);
});

test('NestJS routes', () => {
  expect(routes(ts(`
import { Controller, Get, Post } from '@nestjs/common';
@Controller('cats')
export class Cats {
  @Get() all() {}
  @UseGuards(Auth) @Get(':id') // comment
  one() {}
  @Post(['a', '/b/']) make() {}
}
@Injectable() class Service { @Get('no') x() {} }`)).sort()).toEqual(['GET /cats', 'GET /cats/:id', 'POST /cats/a', 'POST /cats/b']);
});

test('captures what is needed to credit callers of generated clients', () => {
  const client = ts(`// This file is auto-generated by @hey-api/openapi-ts
import { client } from './client.gen';
export class ItemsService {
  public static readItems<T extends boolean = true>(options?: Options<T>) {
    return (options?.client ?? client).get<A, unknown, T>({ responseType: 'json', url: '/api/v1/items/', ...options });
  }
}
export const legacy = () => __request(OpenAPI, { method: 'POST', url: '/api/v1/old/{id}' });`);
  expect(client.httpCalls).toEqual([
    { method: 'GET', url: '/api/v1/items/', line: 5, scopes: ['ItemsService.readItems'] },
    { method: 'POST', url: '/api/v1/old/{id}', line: 8, scopes: ['legacy'] },
  ]);
  const page = ts("import { ItemsService as Items } from '@/client';\nuseQuery({ queryFn: () => Items.readItems() });\nrun(Items);", 'p.tsx');
  expect(page.uses).toEqual([{ local: 'Items', member: 'readItems', line: 2 }, { local: 'Items', member: null, line: 3 }]);
  expect(page.bindings).toEqual([{ local: 'Items', imported: 'ItemsService', specifier: '@/client' }]);
});

test('keeps the generated index that leads to a generated client, and nothing else generated', async () => {
  const header = '// This file is auto-generated by @hey-api/openapi-ts\n';
  const graph = await analyzeFiles({
    'client/index.ts': `${header}export { ItemsService } from './sdk.gen';`,
    'client/sdk.gen.ts': `${header}export class ItemsService { static readItems() { return client.get({ url: '/items' }); } }`,
    'client/types.gen.ts': `${header}export type A = 1;`,
    'page.ts': "import { ItemsService } from './client';\nclass Mine extends ItemsService {}",
  });
  expect(graph.edges.map((e) => `${e.source} ${e.kind} ${e.target}`)).toEqual([
    'client/index.ts imports client/sdk.gen.ts', 'page.ts imports client/index.ts', 'page.ts extends client/sdk.gen.ts',
  ]);
  expect(graph.skipped).toEqual([{ path: 'client/types.gen.ts', reason: 'generated', files: 1 }]);
});
