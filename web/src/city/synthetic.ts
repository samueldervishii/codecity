import { type CityGraph, type Edge, type FileNode, type FolderNode, OTHER_LANGUAGE, ROOT_ID, SCHEMA_VERSION } from '@codeverse/shared';

/** Small seeded random generator (mulberry32). */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LANGUAGES: CityGraph['languages'] = [
  { id: 'typescript', label: 'TypeScript', color: '#3b82f6', shape: 'setback' },
  { id: 'javascript', label: 'JavaScript', color: '#facc15', shape: 'slab' },
  { id: 'python', label: 'Python', color: '#34d399', shape: 'cylinder' },
  { id: 'java', label: 'Java', color: '#f97316', shape: 'octagon' },
  OTHER_LANGUAGE,
].map((language) => ({ ...language, files: 0, loc: 0 }) as CityGraph['languages'][number]);
const AREAS = ['frontend', 'backend', 'ingestion', 'services', 'shared', 'scripts', 'admin', 'docs-site'];
const PARTS = ['core', 'api', 'models', 'utils', 'views', 'hooks', 'jobs', 'auth', 'billing', 'search', 'events', 'storage'];

/** A made-up repo for testing large cities. Always the same for the same size. */
export function syntheticGraph(size = 3000): CityGraph {
  const next = random(size);
  const choose = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const folders = new Map<string, FolderNode>([[ROOT_ID, { kind: 'folder', id: ROOT_ID, name: `synthetic-${size}`, parent: null }]]);
  const files: FileNode[] = [];
  const addFolder = (parent: string, name: string): string => {
    const id = parent === ROOT_ID ? name : `${parent}/${name}`;
    if (!folders.has(id)) folders.set(id, { kind: 'folder', id, name, parent });
    return id;
  };
  while (files.length < size) {
    const area = Math.floor(next() ** 1.7 * AREAS.length);
    let parent = addFolder(ROOT_ID, AREAS[area] as string);
    for (let depth = Math.floor(next() * 4); depth > 0; depth--) parent = addFolder(parent, choose(PARTS));
    const language = LANGUAGES[next() < 0.75 ? area % 4 : Math.floor(next() * 5)] as CityGraph['languages'][number];
    for (let count = Math.min(size - files.length, 3 + Math.floor(next() * 14)); count > 0; count--) {
      const name = `file${files.length}.${language.id}`;
      // Log-normal sizes: many small files, a few huge ones, as in real repos.
      const loc = Math.max(1, Math.round(Math.exp(4.3 + 1.1 * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()))));
      const complexity = language.id === 'other' ? null : Math.round(loc * (0.05 + next() * 0.25));
      language.files++;
      language.loc += loc;
      files.push({
        kind: 'file', id: `${parent}/${name}`, name, parent, language: language.id,
        metrics: { loc, functions: complexity === null ? null : Math.ceil(complexity / 4), complexity },
        classes: [], functions: [], routes: [], httpCalls: [], externals: [],
        warning: complexity !== null && next() < 0.01 ? 'partly parsed: 1 syntax error' : null,
      });
    }
  }
  const more = random(size + 1);
  for (const file of files) {
    // Splits the complexity over the functions, some of it outside them.
    let left = file.metrics.complexity ?? 0;
    for (let i = 0; i < (file.metrics.functions ?? 0); i++) {
      const complexity = Math.max(1, Math.round((left / 2) * more() ** 2));
      if (complexity > left) break;
      left -= complexity;
      file.functions.push({ name: `function${i + 1}`, line: 1 + Math.floor(((i + 0.5) / file.metrics.functions!) * file.metrics.loc!), complexity });
    }
    if (file.metrics.functions !== null) file.metrics.functions = file.functions.length;
  }
  // Mostly imports from nearby files, plus a few files that everybody uses.
  const edges = new Map<string, Edge>();
  files.forEach((file, i) => {
    for (let count = Math.floor(next() ** 2 * 9); count > 0; count--) {
      const other = next() < 0.65 ? i + Math.round((next() - 0.5) * 60) : Math.floor(next() ** 4 * size);
      const target = files[other];
      if (!target || target === file || file.language === 'other') continue;
      const status = next() < 0.04 ? 'INFERRED' : 'CONFIRMED';
      edges.set(`${file.id}\0${target.id}`, { kind: 'imports', source: file.id, target: target.id, status, occurrences: [{ line: count, status }] });
    }
  });
  const languages = LANGUAGES.map((language) => ({ ...language })).filter((language) => language.files > 0);
  for (const language of LANGUAGES) language.files = language.loc = 0;
  return {
    schemaVersion: SCHEMA_VERSION, analyzerVersion: 0,
    repo: { owner: 'demo', name: `synthetic-${size}`, url: '', commit: '0'.repeat(40) },
    options: { includeTests: false }, languages, nodes: [...folders.values(), ...files], edges: [...edges.values()], skipped: [], unresolved: [],
  };
}
