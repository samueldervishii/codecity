import type { Parser } from 'web-tree-sitter';
import { loadParser, withTree } from '../treeSitter.ts';
import type { LanguageAdapter } from '../types.ts';
import { analyze } from './analyze.ts';
import { isProjectFile } from './projects.ts';
import { PythonResolver } from './resolver.ts';

let parser: Parser;

export const pythonAdapter: LanguageAdapter = {
  language: { id: 'python', label: 'Python', color: '#34c77b', shape: 'cylinder' },
  extensions: ['.py'],
  testFile: /^(test_.*|.*_test|conftest)\.py$/,
  isConfigFile: isProjectFile,
  async init() { parser = await loadParser('tree-sitter-python/tree-sitter-python.wasm'); },
  parse: ({ text }, timeoutMs) => withTree(parser, text, timeoutMs, (tree) => analyze(tree, text)),
  createResolver: (project) => new PythonResolver(project),
};
