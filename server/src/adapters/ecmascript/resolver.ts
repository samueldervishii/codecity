import { isBuiltin } from 'node:module';
import path from 'node:path/posix';
import type { ProjectIndex, RawRef, Resolution, Resolver } from '../types.ts';
import { parseJsonc } from './jsonc.ts';
import { TsConfigs } from './tsconfig.ts';

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.json'];
const SCRIPT = /\.([cm]?[jt]sx?|vue|svelte)$/;
/** TypeScript lets you import "./x.js" and mean "./x.ts". */
const TS_FOR_JS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'], '.jsx': ['.tsx'], '.mjs': ['.mts', '.d.mts'], '.cjs': ['.cts', '.d.cts'],
};

/** Names found in so many folders that finding one next door means nothing. */
const COMMON = /^(index|main|types?|utils?|helpers?|config|constants?|common)$/;

export const isEcmaConfigFile = (file: string): boolean =>
  /(^|\/)(package|[tj]sconfig[^/]*)\.json$/.test(file) && !/(^|\/)node_modules\//.test(file);

interface PackageJson {
  name?: string; main?: unknown; module?: unknown; source?: unknown; types?: unknown; exports?: unknown;
}

export class EcmaResolver implements Resolver {
  readonly #project: ProjectIndex;
  readonly #tsconfigs: TsConfigs;
  /** Packages that live in this repo, by name. */
  readonly #workspace = new Map<string, { folder: string; json: PackageJson }>();
  readonly #cache = new Map<string, Resolution>();
  /** Folders directly inside each folder that hold analyzed files at any depth. */
  readonly #subfolders = new Map<string, Set<string>>();

  constructor(project: ProjectIndex) {
    this.#project = project;
    this.#tsconfigs = new TsConfigs(project.configs);
    for (const [file, text] of project.configs) {
      if (path.basename(file) !== 'package.json') continue;
      const json = parseJsonc(text) as PackageJson | null;
      if (typeof json?.name === 'string') this.#workspace.set(json.name, { folder: path.dirname(file), json });
    }
    for (const file of project.facts.keys()) {
      for (let folder = path.dirname(file); folder !== '.'; folder = path.dirname(folder)) {
        const parent = path.dirname(folder);
        const inside = this.#subfolders.get(parent);
        if (inside?.has(folder)) break;
        if (inside) inside.add(folder);
        else this.#subfolders.set(parent, new Set([folder]));
      }
    }
  }

  resolve(ref: RawRef, from: string): Resolution {
    if ('symbol' in ref) {
      const found = this.resolveSymbol(ref.symbol, from);
      // Base classes from this file or from a library are not relations between buildings.
      return found && found.path !== from ? { type: 'file', path: found.path, status: 'CONFIRMED' } : { type: 'ignored' };
    }
    if (ref.specifier === null) return { type: 'unresolved', reason: 'computed at run time' };
    const result = this.#module(ref.specifier, from);
    if (ref.kind === 'imports' && result.type === 'unresolved') return this.#merged(ref.specifier, from) ?? result;
    if (ref.kind !== 'references') return result;
    // new URL('./x', import.meta.url) often points to assets or folders; only source files matter.
    return result.type === 'file' ? { ...result, status: 'INFERRED' } : { type: 'ignored' };
  }

  resolveSymbol(name: string, from: string): { path: string; symbol: string } | null {
    const [head, ...rest] = name.split('.') as [string, ...string[]];
    const facts = this.#project.facts.get(from);
    const binding = facts?.bindings.find((b) => b.local === head);
    if (!binding) return rest.length === 0 && this.#declares(from, head) ? { path: from, symbol: head } : null;
    const target = this.#module(binding.specifier, from);
    if (target.type !== 'file') return null;
    if (binding.imported !== '*') return this.#follow(target.path, binding.imported, new Set());
    return rest[0] ? this.#follow(target.path, rest[0], new Set()) : null;
  }

  /**
   * Some builds copy several folders into one, so that "./platform.js" means
   * desktop/platform.js or web/platform.js. When an import is not found, looks for it in
   * the folders next to this one. A file that lacks an imported name cannot be the one meant.
   */
  #merged(specifier: string, from: string): Resolution | null {
    const folder = path.dirname(from);
    const wanted = specifier.replace(/[?#].*$/, '');
    if (!wanted.startsWith('./') || folder === '.' || COMMON.test(path.basename(wanted).replace(SCRIPT, ''))) return null;
    const names = this.#project.facts.get(from)?.bindings.flatMap((b) => (b.specifier === specifier && b.imported !== '*' ? b.imported : [])) ?? [];
    const paths: string[] = [];
    for (const sibling of this.#subfolders.get(path.dirname(folder)) ?? []) {
      const base = path.join(sibling, wanted);
      if (sibling === folder || !base.startsWith(`${sibling}/`)) continue;
      const file = this.#file(base, /\.[cm]?tsx?$/.test(from));
      if (file && this.#mayExport(file, names)) paths.push(file);
    }
    if (paths.length === 0) return null;
    const detail = paths.length === 1 ? 'probably merged at build' : `one of ${paths.length} variants`;
    return { type: 'files', targets: paths.sort().map((path) => ({ path, status: 'INFERRED', detail })) };
  }

  /** False only when the file's exports are known and one of the names is not among them. */
  #mayExport(file: string, names: string[]): boolean {
    const facts = this.#project.facts.get(file);
    if (!facts) return false; // not a building with known code
    const exported = new Set(facts.exports.map((e) => e.name));
    return exported.size === 0 || exported.has('*') || names.every((name) => exported.has(name));
  }

  #declares(file: string, name: string): boolean {
    const facts = this.#project.facts.get(file);
    return !!facts && (facts.classes.some((c) => c.name === name) || facts.functions.some((f) => f.name === name)
      || facts.httpClients.some((c) => c.name === name));
  }

  /** Follows re-exports, so importing from an index.ts finds the file that declares the symbol. */
  #follow(file: string, name: string, seen: Set<string>): { path: string; symbol: string } | null {
    const key = `${file}\0${name}`;
    const facts = this.#project.facts.get(file);
    if (!facts || seen.has(key)) return null;
    seen.add(key);
    const next = (specifier: string, symbol: string) => {
      const target = this.#module(specifier, file);
      return target.type === 'file' ? this.#follow(target.path, symbol, seen) : null;
    };
    const direct = facts.exports.find((e) => e.name === name);
    if (direct?.from !== undefined) return direct.local === '*' ? null : next(direct.from, direct.local);
    if (direct) {
      // import { a } from './a'; export { a };
      const binding = facts.bindings.find((b) => b.local === direct.local);
      return binding ? (binding.imported === '*' ? null : next(binding.specifier, binding.imported)) : { path: file, symbol: direct.local };
    }
    if (name === 'default') return null; // `export *` leaves the default export out
    for (const star of facts.exports) {
      const found = star.name === '*' && star.from ? next(star.from, name) : null;
      if (found) return found;
    }
    return null;
  }

  #module(specifier: string, from: string): Resolution {
    const folder = path.dirname(from);
    const key = `${folder}\0${/\.[cm]?tsx?$/.test(from)}\0${specifier}`;
    let result = this.#cache.get(key);
    if (!result) this.#cache.set(key, result = this.#findModule(specifier, folder, /\.[cm]?tsx?$/.test(from)));
    return result;
  }

  #findModule(raw: string, folder: string, fromTs: boolean): Resolution {
    const missing: Resolution = { type: 'unresolved', reason: 'not found' };
    const specifier = raw.replace(/[?#].*$/, '') || raw; // "./icon.svg?react"
    if (/^\.\.?(\/|$)/.test(specifier)) {
      const file = this.#file(path.join(folder, specifier), fromTs, /(^|\/)\.{0,2}\/?$/.test(specifier));
      return file ? this.#found(file) : missing;
    }
    if (/^(https?:)?\/\//.test(specifier)) {
      return { type: 'external', name: specifier.replace(/^(https?:)?\/\//, '').split('/')[0] as string };
    }
    if (specifier.startsWith('/')) { // served from the project root by bundlers and web servers
      const file = this.#file(specifier.slice(1), fromTs);
      if (file) return this.#found(file, 'INFERRED');
      // "/logo.svg" is served from a public folder whose place depends on the bundler.
      return path.extname(specifier) && !SCRIPT.test(specifier) ? { type: 'ignored' } : missing;
    }

    let aliasMatched = false;
    for (const config of this.#tsconfigs.forFolder(folder)) {
      for (const alias of config.paths) {
        const middle = matchAlias(alias, specifier);
        if (middle === null) continue;
        for (const target of alias.targets) {
          const file = this.#file(target.replace('*', () => middle), fromTs);
          if (file) return this.#found(file);
        }
        // "*" matches every package name, so it says nothing about where this one lives.
        if (alias.prefix !== '') aliasMatched = true;
        break; // TypeScript only tries the best pattern
      }
      if (config.baseUrl !== null) {
        const file = this.#file(path.join(config.baseUrl, specifier), fromTs);
        if (file) return this.#found(file);
      }
    }
    const name = packageName(specifier);
    const local = this.#workspace.get(name);
    if (local) return this.#workspaceFile(local, specifier.slice(name.length + 1), fromTs);
    if (aliasMatched || specifier.startsWith('#')) return missing;
    if (isBuiltin(specifier)) return { type: 'external', name: `node:${name.replace(/^node:/, '')}` };
    return { type: 'external', name };
  }

  /** Imports of a package from the same monorepo. */
  #workspaceFile(local: { folder: string; json: PackageJson }, subpath: string, fromTs: boolean): Resolution {
    const { folder, json } = local;
    const declared = subpath
      ? exportTargets(json.exports, `./${subpath}`)
      : [...exportTargets(json.exports, '.'), json.source, json.module, json.main, json.types];
    for (const target of declared) {
      const file = typeof target === 'string' ? this.#file(path.join(folder, target), fromTs) : null;
      if (file && SCRIPT.test(file)) return this.#found(file);
    }
    // package.json usually points at build output, which is not in the repo. Guess the source.
    for (const guess of subpath ? [subpath, `src/${subpath}`] : ['src/index', 'index', 'src/main']) {
      const file = this.#file(path.join(folder, guess), fromTs);
      if (file) return this.#found(file, 'INFERRED');
    }
    return { type: 'unresolved', reason: 'not found' };
  }

  #found(file: string, status: 'CONFIRMED' | 'INFERRED' = 'CONFIRMED'): Resolution {
    return { type: 'file', path: file, status };
  }

  /** Finds the file behind an extensionless path, the way TypeScript and bundlers do. */
  #file(base: string, fromTs: boolean, folderOnly = false): string | null {
    const { paths } = this.#project;
    if (base.startsWith('..')) return null; // outside the repo
    if (!folderOnly) {
      const extension = path.extname(base);
      const swapped = (TS_FOR_JS[extension] ?? []).map((e) => base.slice(0, -extension.length) + e);
      const exact = fromTs ? [...swapped, base] : [base, ...swapped];
      for (const file of [...exact, ...EXTENSIONS.map((e) => base + e)]) if (paths.has(file)) return file;
    }
    for (const extension of EXTENSIONS) {
      const index = path.join(base, `index${extension}`);
      if (paths.has(index)) return index;
    }
    return null;
  }
}

function matchAlias(alias: { prefix: string; suffix: string; exact: boolean }, specifier: string): string | null {
  if (alias.exact) return specifier === alias.prefix ? '' : null;
  if (specifier.length < alias.prefix.length + alias.suffix.length) return null;
  if (!specifier.startsWith(alias.prefix) || !specifier.endsWith(alias.suffix)) return null;
  return specifier.slice(alias.prefix.length, specifier.length - alias.suffix.length);
}

/** "@scope/name/sub" gives "@scope/name". */
const packageName = (specifier: string): string =>
  specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

/** All files the "exports" field of package.json lists for a subpath, whatever their condition. */
function exportTargets(exports: unknown, subpath: string): string[] {
  if (typeof exports === 'string') return subpath === '.' ? [exports] : [];
  if (typeof exports !== 'object' || !exports) return [];
  const map = exports as Record<string, unknown>;
  const leaves = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : typeof value === 'object' && value ? Object.values(value).flatMap(leaves) : [];
  if (!Object.keys(map).some((key) => key.startsWith('.'))) return subpath === '.' ? leaves(map) : [];
  if (subpath in map) return leaves(map[subpath]);
  for (const [key, value] of Object.entries(map)) {
    const [prefix, suffix] = key.split('*') as [string, string | undefined];
    if (suffix === undefined) continue;
    const middle = matchAlias({ prefix, suffix, exact: false }, subpath);
    if (middle !== null) return leaves(value).map((target) => target.replace('*', () => middle));
  }
  return [];
}
