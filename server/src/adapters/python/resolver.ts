import path from 'node:path/posix';
import type { ProjectIndex, RawRef, Resolution, Resolver } from '../types.ts';
import { type Project, readProjects, spelling } from './projects.ts';
import { STDLIB } from './stdlib.ts';

/** A module or package on disk. A folder without __init__.py is a package too, but has no file of its own. */
interface Module { file: string | null; folder: string | null }
type Status = 'CONFIRMED' | 'INFERRED';

const MISSING: Resolution = { type: 'unresolved', reason: 'not found' };

export class PythonResolver implements Resolver {
  readonly #project: ProjectIndex;
  readonly #projects: Project[];
  /** Folders that hold Python files, directly or deeper. */
  readonly #folders = new Set<string>();
  readonly #needs: Set<string>;
  readonly #cache = new Map<string, Resolution | { module: Module; status: Status; detail?: string }>();

  constructor(project: ProjectIndex) {
    this.#project = project;
    this.#projects = readProjects(project.configs).sort((a, b) => b.folder.length - a.folder.length);
    this.#needs = new Set(this.#projects.flatMap((p) => [...p.needs]));
    for (const file of project.paths) {
      if (!file.endsWith('.py')) continue;
      for (let folder = path.dirname(file); !this.#folders.has(folder); folder = path.dirname(folder)) this.#folders.add(folder);
    }
  }

  resolve(ref: RawRef, from: string): Resolution {
    if ('symbol' in ref) {
      const found = this.resolveSymbol(ref.symbol, from);
      return found && found.path !== from ? { type: 'file', path: found.path, status: 'CONFIRMED' } : { type: 'ignored' };
    }
    if (ref.specifier === null) return { type: 'unresolved', reason: 'computed at run time' };
    const [specifier, name] = ref.specifier.split(':') as [string, string | undefined];
    const found = this.#module(specifier, from);
    if ('type' in found) return found;
    const file = this.#member(found.module, name);
    // A folder without __init__.py is no building, and importing it alone runs nothing.
    if (file === null) return name === undefined || name === '*' ? { type: 'ignored' } : MISSING;
    return found.status === 'CONFIRMED' ? { type: 'file', path: file, status: 'CONFIRMED' }
      : { type: 'files', targets: [{ path: file, status: 'INFERRED', detail: found.detail }] };
  }

  resolveSymbol(name: string, from: string): { path: string; symbol: string } | null {
    const [head, ...rest] = name.split('.') as [string, ...string[]];
    const facts = this.#project.facts.get(from);
    const binding = facts?.bindings.findLast((b) => b.local === head);
    if (!binding) {
      if (facts?.exports.some((e) => e.name === head)) return rest.length === 0 ? { path: from, symbol: head } : null;
      return rest.length === 0 ? this.#star(from, head, new Set()) : null;
    }
    const found = this.#module(binding.specifier, from);
    if ('type' in found || found.status !== 'CONFIRMED') return null;
    let module: Module | null = found.module;
    let steps = rest;
    if (binding.imported !== '*') steps = [binding.imported, ...rest];
    // Walk down through submodules until something is a name inside a module.
    for (const [i, step] of steps.entries()) {
      const below: Module | null = this.#submodule(module, step);
      if (!below || (module.file && this.#member(module, step) === module.file)) {
        return i === steps.length - 1 && module.file ? this.#follow(module.file, step, new Set()) : null;
      }
      module = below;
    }
    return null;
  }

  // ---- Names inside modules ----

  /** File that `from module import name` leads to: a submodule, or the module that holds the name. */
  #member({ file, folder }: Module, name: string | undefined): string | null {
    if (name === undefined || name === '*' || !folder) return file;
    const below = this.#submodule({ file, folder }, name);
    if (!below) return file;
    // Python looks inside __init__.py first. When that got the name from its own package, it is the submodule.
    const inside = file ? this.#project.facts.get(file)?.exports.filter((e) => e.name === name) ?? [] : [];
    const isSubmodule = inside.length === 0 || inside.some((e) => {
      const origin = e.from !== undefined && e.local === name ? this.#module(e.from, file!) : null;
      return origin !== null && 'module' in origin && origin.module.file === file;
    });
    return isSubmodule ? below.file : file;
  }

  /** Follows names that a module only passes on, as many __init__.py files do, to where they are written. */
  #follow(file: string, name: string, seen: Set<string>): { path: string; symbol: string } | null {
    const key = `${file}\0${name}`;
    const facts = this.#project.facts.get(file);
    if (!facts || seen.has(key)) return null;
    seen.add(key);
    const direct = facts.exports.findLast((e) => e.name === name);
    if (!direct) return this.#star(file, name, seen);
    if (direct.from === undefined) return { path: file, symbol: name };
    const next = this.#module(direct.from, file);
    if ('type' in next) return null;
    const target = this.#member(next.module, direct.local);
    return target && target === next.module.file ? this.#follow(target, direct.local, seen) : null;
  }

  #star(file: string, name: string, seen: Set<string>): { path: string; symbol: string } | null {
    for (const { name: exported, from } of this.#project.facts.get(file)?.exports ?? []) {
      if (exported !== '*' || !from) continue;
      const next = this.#module(from, file);
      const found = 'type' in next || !next.module.file ? null : this.#follow(next.module.file, name, seen);
      if (found) return found;
    }
    return null;
  }

  // ---- Modules ----

  #module(specifier: string, from: string) {
    const key = `${specifier.startsWith('.') ? path.dirname(from) : from}\0${specifier}`;
    let found = this.#cache.get(key);
    if (!found) this.#cache.set(key, found = specifier.startsWith('.') ? this.#relative(specifier, from) : this.#absolute(specifier, from));
    return found;
  }

  #relative(specifier: string, from: string): Resolution | { module: Module; status: Status } {
    const dots = /^\.+/.exec(specifier)![0].length;
    let folder = path.dirname(from);
    for (let i = 1; i < dots; i++) {
      if (folder === '.') return MISSING; // outside the repo
      folder = path.dirname(folder);
    }
    const module = this.#at(folder, specifier.slice(dots));
    return module ? { module, status: 'CONFIRMED' } : MISSING;
  }

  /**
   * Python tries a list of folders that depends on how the program is started. The folders here are the ones
   * that work in practice: where the file's own package starts, then the roots of the projects around it.
   */
  #absolute(specifier: string, from: string): Resolution | { module: Module; status: Status; detail?: string } {
    const parts = specifier.split('.');
    const top = parts[0]!;
    const external: Resolution = { type: 'external', name: top === 'google' ? parts.slice(0, 2).join('.') : top };
    if (STDLIB.has(top) && parts.length === 1) return external;

    const around = this.#projects.filter((p) => isInside(from, p.folder));
    const marked = [...new Set([...around.flatMap((p) => p.roots), 'src', '.'])];
    const own = this.#packageRoot(from);
    let partly = false;
    for (const root of new Set([own, ...marked])) {
      const module = this.#at(root, specifier);
      const isLibrary = STDLIB.has(top) || this.#needs.has(spelling(top));
      if (module && (module.file !== from || module.folder)) { // a package may import itself, a module does not
        // Next to redis.py, `import redis` still means the library, if the project asks for it.
        if (isLibrary && !marked.includes(root)) continue;
        if (isLibrary && module.file === null) continue;
        return { module, status: 'CONFIRMED' };
      }
      if (!isLibrary && marked.includes(root) && this.#at(root, top)?.file) partly = true;
    }
    if (STDLIB.has(top)) return external;

    const elsewhere = this.#inOtherProject(specifier, top, from, around);
    if (elsewhere) return elsewhere;
    if (partly) return MISSING;
    if (this.#needs.has(spelling(top))) return external;

    // A folder further up that nothing marks as a root, such as "backend" without a project file.
    for (let root = path.dirname(own); root !== '.'; root = path.dirname(root)) {
      const module = this.#at(root, specifier);
      // Python does not start inside a package, except for code that is loaded in a special way and names itself.
      const plausible = !this.#project.paths.has(`${root}/__init__.py`) || isInside(from, path.join(root, top));
      if (plausible && module?.file && module.file !== from) return { module, status: 'INFERRED', detail: `${specifier}, if Python starts in ${root}` };
    }
    return external;
  }

  /** Packages of a monorepo use each other once they are installed. */
  #inOtherProject(specifier: string, top: string, from: string, around: Project[]) {
    const needs = new Set(around.flatMap((p) => [...p.needs]));
    const found = this.#projects.filter((p) => !around.includes(p)).flatMap((p) => {
      const module = p.roots.map((root) => this.#at(root, specifier)).find((m) => m?.file && m.file !== from);
      return module ? [{ module, asked: (p.name !== null && needs.has(p.name)) || needs.has(spelling(top)), folder: p.folder }] : [];
    });
    const asked = found.filter((f) => f.asked);
    if (asked.length === 1) return { module: asked[0]!.module, status: 'CONFIRMED' as const };
    // Not asked for: only a real package with a name of its own is worth a guess.
    const [only] = found;
    if (found.length !== 1 || !only || COMMON.test(top) || !this.#project.paths.has(path.join(this.#rootOf(only.module, specifier), top, '__init__.py'))) return null;
    return { module: only.module, status: 'INFERRED' as const, detail: `${specifier}, from ${only.folder}` };
  }

  #rootOf(module: Module, specifier: string): string {
    let folder = module.folder ?? module.file!.replace(/\.py$/, '');
    for (const _ of specifier.split('.')) folder = path.dirname(folder);
    return folder;
  }

  /** Folder that holds the outermost package around a file. */
  #packageRoot(file: string): string {
    let folder = path.dirname(file);
    while (folder !== '.' && this.#project.paths.has(`${folder}/__init__.py`)) folder = path.dirname(folder);
    return folder;
  }

  /** The module "a.b" below a folder, or null. An empty name is the folder itself. */
  #at(root: string, name: string): Module | null {
    const base = path.join(root, name.replaceAll('.', '/'));
    const { paths } = this.#project;
    const init = path.join(base, '__init__.py');
    if (paths.has(init)) return { file: init, folder: base };
    if (name && paths.has(`${base}.py`)) return { file: `${base}.py`, folder: null };
    return this.#folders.has(base) ? { file: null, folder: base } : null;
  }

  #submodule({ folder }: Module, name: string): Module | null {
    return folder ? this.#at(folder, name) : null;
  }
}

const COMMON = /^(app|src|tests?|utils?|helpers?|common|core|config|main|models?|scripts?|examples?|lib)$/;
const isInside = (file: string, folder: string): boolean => folder === '.' || file.startsWith(`${folder}/`);
