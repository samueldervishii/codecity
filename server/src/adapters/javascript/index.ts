import type { Parser } from 'web-tree-sitter';
import { analyze } from '../ecmascript/analyze.ts';
import { isGeneratedClient } from '../ecmascript/generatedClient.ts';
import { EcmaResolver, isEcmaConfigFile } from '../ecmascript/resolver.ts';
import { loadParser, withTree } from '../treeSitter.ts';
import type { LanguageAdapter } from '../types.ts';

let parser: Parser;

export const javascriptAdapter: LanguageAdapter = {
  language: { id: 'javascript', label: 'JavaScript', color: '#facc15', shape: 'slab' },
  extensions: ['.js', '.jsx', '.mjs', '.cjs'],
  isConfigFile: isEcmaConfigFile,
  isGeneratedClient,
  async init() {
    parser = await loadParser('tree-sitter-javascript/tree-sitter-javascript.wasm');
  },
  parse: ({ text }, timeoutMs) => withTree(parser, text, timeoutMs, (tree) => analyze(tree, text)),
  createResolver: (project) => new EcmaResolver(project),
};
