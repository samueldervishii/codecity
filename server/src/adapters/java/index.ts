import type { Parser } from 'web-tree-sitter';
import { loadParser, withTree } from '../treeSitter.ts';
import type { LanguageAdapter } from '../types.ts';
import { analyze } from './analyze.ts';
import { isBuildFile, SOURCE_ROOT } from './modules.ts';
import { JavaResolver } from './resolver.ts';

let parser: Parser;

export const javaAdapter: LanguageAdapter = {
  language: { id: 'java', label: 'Java', color: '#ef5a3c', shape: 'octagon' },
  extensions: ['.java'],
  testFile: /(Test|Tests|TestCase|IT)\.java$/,
  sourceRoot: SOURCE_ROOT,
  isConfigFile: isBuildFile,
  async init() { parser = await loadParser('tree-sitter-java/tree-sitter-java.wasm'); },
  parse: ({ text }, timeoutMs) => withTree(parser, text, timeoutMs, (tree) => analyze(tree, text)),
  createResolver: (project) => new JavaResolver(project),
};
