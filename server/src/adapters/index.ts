import { javaAdapter } from './java/index.ts';
import { javascriptAdapter } from './javascript/index.ts';
import { pythonAdapter } from './python/index.ts';
import type { LanguageAdapter } from './types.ts';
import { typescriptAdapter } from './typescript/index.ts';

/** To support a language, write its adapter and add it here. */
export const adapters: LanguageAdapter[] = [typescriptAdapter, javascriptAdapter, pythonAdapter, javaAdapter];

/** Bump when an adapter or the linker changes its output. Part of the cache key. */
export const ANALYZER_VERSION = 3;
