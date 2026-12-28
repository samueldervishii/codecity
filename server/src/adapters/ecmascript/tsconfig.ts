import path from 'node:path/posix';
import { parseJsonc } from './jsonc.ts';

export interface AliasConfig {
  /** Folder that non-relative imports are tried against, if baseUrl is set. */
  baseUrl: string | null;
  /** Most specific pattern first. Targets are repo-relative and may contain "*". */
  paths: { prefix: string; suffix: string; exact: boolean; targets: string[] }[];
}

interface RawConfig {
  extends?: string | string[];
  compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
  references?: { path?: string }[];
}

type Merged = { baseUrl: string | null; paths: Record<string, string[]>; pathsBase: string };

/** Finds and reads tsconfig.json / jsconfig.json files, including `extends` and `references`. */
export class TsConfigs {
  readonly #configs: ReadonlyMap<string, string>;
  readonly #byFolder = new Map<string, AliasConfig[]>();

  constructor(configs: ReadonlyMap<string, string>) {
    this.#configs = configs;
  }

  /** Configs that apply to a folder: the nearest one, then the ones it references. */
  forFolder(folder: string): AliasConfig[] {
    const known = this.#byFolder.get(folder);
    if (known) return known;
    let result: AliasConfig[] = [];
    const file = ['tsconfig.json', 'jsconfig.json'].map((n) => path.join(folder, n)).find((f) => this.#configs.has(f));
    if (file) result = [file, ...this.#references(file)].map((f) => this.#load(f));
    else if (folder !== '.') result = this.forFolder(path.dirname(folder));
    this.#byFolder.set(folder, result);
    return result;
  }

  #read(file: string): RawConfig {
    const parsed = parseJsonc(this.#configs.get(file) ?? '');
    return typeof parsed === 'object' && parsed ? parsed as RawConfig : {};
  }

  #references(file: string): string[] {
    const { references } = this.#read(file);
    if (!Array.isArray(references)) return [];
    return references.flatMap((r) => this.#locate(file, r?.path) ?? []);
  }

  #locate(from: string, target: unknown): string | null {
    if (typeof target !== 'string' || !target.startsWith('.')) return null; // configs from npm packages are not in the repo
    const base = path.join(path.dirname(from), target);
    return [base, `${base}.json`, path.join(base, 'tsconfig.json')].find((f) => this.#configs.has(f)) ?? null;
  }

  #merge(file: string, seen: Set<string>): Merged {
    const raw = this.#read(file);
    let merged: Merged = { baseUrl: null, paths: {}, pathsBase: '.' };
    if (seen.has(file)) return merged;
    seen.add(file);
    for (const parent of [raw.extends ?? []].flat()) {
      const at = this.#locate(file, parent);
      if (!at) continue;
      const inherited = this.#merge(at, seen);
      merged = {
        baseUrl: inherited.baseUrl ?? merged.baseUrl,
        ...(Object.keys(inherited.paths).length ? { paths: inherited.paths, pathsBase: inherited.pathsBase } : { paths: merged.paths, pathsBase: merged.pathsBase }),
      };
    }
    const folder = path.dirname(file);
    const options = raw.compilerOptions ?? {};
    if (typeof options.baseUrl === 'string') merged.baseUrl = path.join(folder, options.baseUrl);
    if (options.paths && typeof options.paths === 'object') {
      merged.paths = options.paths;
      merged.pathsBase = folder;
    }
    return merged;
  }

  #load(file: string): AliasConfig {
    const { baseUrl, paths, pathsBase } = this.#merge(file, new Set());
    const base = baseUrl ?? pathsBase;
    const entries = Object.entries(paths).filter(([, targets]) => Array.isArray(targets)).map(([pattern, targets]) => {
      const star = pattern.indexOf('*');
      return {
        prefix: star === -1 ? pattern : pattern.slice(0, star),
        suffix: star === -1 ? '' : pattern.slice(star + 1),
        exact: star === -1,
        targets: targets.filter((t) => typeof t === 'string')
          .map((t) => t.startsWith('${configDir}') ? path.join(path.dirname(file), t.slice(12)) : path.join(base, t)),
      };
    });
    entries.sort((a, b) => Number(b.exact) - Number(a.exact) || b.prefix.length - a.prefix.length);
    return { baseUrl, paths: entries };
  }
}
