import type { Parser } from 'web-tree-sitter';
import { analyze } from '../ecmascript/analyze.ts';
import { isGeneratedClient } from '../ecmascript/generatedClient.ts';
import { EcmaResolver, isEcmaConfigFile } from '../ecmascript/resolver.ts';
import { loadParser, withTree } from '../treeSitter.ts';
import type { LanguageAdapter } from '../types.ts';

let typescript: Parser;
let tsx: Parser;

export const typescriptAdapter: LanguageAdapter = {
  language: { id: 'typescript', label: 'TypeScript', color: '#3b82f6', shape: 'setback' },
  extensions: ['.ts', '.tsx', '.mts', '.cts'],
  isConfigFile: isEcmaConfigFile,
  isGeneratedClient,
  async init() {
    typescript = await loadParser('tree-sitter-typescript/tree-sitter-typescript.wasm');
    tsx = await loadParser('tree-sitter-typescript/tree-sitter-tsx.wasm');
  },
  // `<T>value` casts are only valid outside .tsx, so the two need different grammars.
  parse: ({ path, text }, timeoutMs) =>
    withTree(path.endsWith('.tsx') ? tsx : typescript, text, timeoutMs, (tree) => analyze(tree, text)),
  createResolver: (project) => new EcmaResolver(project),
};
