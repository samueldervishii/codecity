import path from 'node:path';
import { fileURLToPath } from 'node:url';

const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const config = {
  port: number('PORT', 8787),
  cacheDir: process.env.CODEVERSE_CACHE_DIR
    ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.cache/graphs'),
  maxCloneBytes: number('CODEVERSE_MAX_CLONE_MB', 500) * 1024 * 1024,
  cloneTimeoutMs: number('CODEVERSE_CLONE_TIMEOUT_S', 120) * 1000,
  maxFileBytes: number('CODEVERSE_MAX_FILE_KB', 1024) * 1024,
  maxSourceFiles: number('CODEVERSE_MAX_FILES', 30_000),
  parseTimeoutMs: number('CODEVERSE_PARSE_TIMEOUT_S', 5) * 1000,
};

export type Config = typeof config;
