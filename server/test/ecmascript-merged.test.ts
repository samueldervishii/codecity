import { expect, test } from 'vitest';
import { analyzeFiles, arrows } from './helpers.ts';

const details = (graph: Awaited<ReturnType<typeof analyzeFiles>>) =>
  graph.edges.map((e) => `${e.source} > ${e.target}: ${e.status}, ${e.occurrences.map((o) => o.detail).join('; ')}`);

test('imports of files merged by a build step lead to the folders next door', async () => {
  const graph = await analyzeFiles({
    'shared/app.js': "import { store } from './platform.js';\nimport { VERSION } from './version.js';\nimport { clean } from './win.js';",
    'shared/win.js': 'export const clean = 1;',
    'shared/picture.js': 'export function readPicture() {}',
    'desktop/platform.js': "import { readPicture } from './picture.js';\nexport const store = 1;",
    'web/platform.js': "import { clean } from './win.js';\nexport const store = 2;",
    // Same name as shared/picture.js, but it does not have what desktop/platform.js imports.
    'api/picture.js': 'export const GET = 1;',
  });
  expect(details(graph)).toEqual([
    'desktop/platform.js > shared/picture.js: INFERRED, probably merged at build',
    'shared/app.js > desktop/platform.js: INFERRED, one of 2 variants',
    'shared/app.js > shared/win.js: CONFIRMED, ./win.js',
    'shared/app.js > web/platform.js: INFERRED, one of 2 variants',
    'web/platform.js > shared/win.js: INFERRED, probably merged at build',
  ]);
  expect(graph.unresolved.map((u) => u.specifier)).toEqual(['./version.js']); // written by the build
});

test('a file that exists is never replaced by one next door', async () => {
  const graph = await analyzeFiles({ 'a/x.js': "import './platform.js'", 'a/platform.js': '', 'b/platform.js': '' });
  expect(arrows(graph)).toEqual(['a/x.js -imports-> a/platform.js']);
});

test('nested paths and extensions work, deeper or unrelated folders do not count', async () => {
  const graph = await analyzeFiles({
    'src/a/x.ts': "import './ui/card.js';\nimport './far';\nimport '../gone';\nimport './deep';",
    'src/b/ui/card.ts': '', 'other/far.ts': '', 'src/b/c/deep.ts': '', 'other/gone.ts': '',
  });
  expect(arrows(graph)).toEqual(['src/a/x.ts -imports-> src/b/ui/card.ts ?']);
  expect(graph.unresolved.map((u) => u.specifier)).toEqual(['./far', '../gone', './deep']);
});

test('common names, root files, assets and base classes are not guessed', async () => {
  const names = ['index', 'utils', 'types', 'config.js', 'constants'];
  const graph = await analyzeFiles({
    'a/x.ts': `${names.map((n) => `import './${n}';`).join('\n')}\nimport './logo.svg';\nimport { Base } from './base';\nclass X extends Base {}`,
    ...Object.fromEntries(names.map((n) => [`b/${n.replace('.js', '')}.ts`, ''])),
    'b/logo.svg': '<svg/>', 'b/base.ts': 'export class Base {}',
    'root.ts': "import './only-in-b';", 'b/only-in-b.ts': '',
  });
  expect(arrows(graph)).toEqual(['a/x.ts -imports-> b/base.ts ?']); // the import, but no "extends"
  expect(graph.unresolved).toHaveLength(7);
});
