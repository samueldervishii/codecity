import path from 'node:path/posix';
import type { ProjectIndex, RawRef, Resolution, Resolver, TypeFact } from '../types.ts';
import { Modules, SOURCE_ROOT } from './modules.ts';

/** A type declared in this repo. */
interface Declared {
  path: string; type: TypeFact;
  module: string;
  /** Folder that holds the packages: "core/src/main/java". */
  root: string;
  test: boolean;
}

/** How a simple name was found. The order is the one Java uses. */
type Way = 'own file' | 'import' | 'inherited' | 'package' | 'wildcard' | 'qualified';
interface Found { way: Way; types: Declared[]; status: 'CONFIRMED' | 'INFERRED'; detail?: string; /** The wildcard import that led here. */ via?: string }

const MISSING: Resolution = { type: 'unresolved', reason: 'not found' };
const IGNORED: Resolution = { type: 'ignored' };

export class JavaResolver implements Resolver {
  readonly #project: ProjectIndex;
  readonly #modules: Modules;
  /** Full name, such as "com.acme.Outer.Inner", to every type called that. */
  readonly #types = new Map<string, Declared[]>();
  readonly #packages = new Set<string>();
  readonly #files = new Map<string, Declared[]>();
  /** Java files that were skipped, by file name. */
  readonly #skipped = new Map<string, string[]>();
  readonly #found = new Map<string, Found | null>();
  #implementers: Map<TypeFact, Set<Declared>> | null = null;
  /** Packages of each module start with this. */
  readonly #prefixes = new Map<string, string>();

  constructor(project: ProjectIndex) {
    this.#project = project;
    this.#modules = new Modules(project.configs);
    for (const file of project.paths) {
      if (!file.endsWith('.java')) continue;
      const facts = project.facts.get(file);
      if (!facts?.types) {
        const name = path.basename(file);
        this.#skipped.set(name, [...(this.#skipped.get(name) ?? []), file]);
        continue;
      }
      const namespace = facts.namespace ?? '';
      const folder = `${path.dirname(file)}/`;
      const inner = `${namespace.replaceAll('.', '/')}/`;
      const root = namespace && folder.endsWith(`/${inner}`) ? folder.slice(0, -inner.length - 1) : SOURCE_ROOT.exec(file)?.[0] ?? folder.slice(0, -1);
      const module = this.#modules.of(file);
      const own = facts.types.map((type) => ({ path: file, type, module, root, test: isTestRoot(`${root}/`) }));
      this.#files.set(file, own);
      if (namespace) {
        this.#packages.add(namespace);
        this.#prefixes.set(module, commonPackage(this.#prefixes.get(module) ?? namespace, namespace));
      }
      for (const declared of own) {
        const full = namespace ? `${namespace}.${declared.type.name}` : declared.type.name;
        const known = this.#types.get(full);
        if (known) known.push(declared);
        else this.#types.set(full, [declared]);
      }
    }
  }

  resolve(ref: RawRef, from: string): Resolution {
    if (!('symbol' in ref)) return this.#import(ref.specifier ?? '', from);
    const found = this.#name(ref.symbol, from);
    if (!found) return IGNORED;
    if (ref.injected) return this.#injected(ref.symbol, found.types, from);
    // The edge of the import already stands for these.
    if (ref.kind === 'uses' && (found.way === 'import' || found.way === 'wildcard')) return IGNORED;
    const shadowed = ref.shadowed ? `${ref.symbol}, or a variable of that name` : undefined;
    return targets(found, shadowed);
  }

  resolveSymbol(name: string, from: string): { path: string; symbol: string } | null {
    const found = this.#name(name, from);
    return found?.types.length === 1 ? { path: found.types[0]!.path, symbol: found.types[0]!.type.name } : null;
  }

  // ---- Imports ----

  #import(specifier: string, from: string): Resolution {
    if (specifier.endsWith('.*')) return this.#wildcard(specifier, from);
    const found = this.#qualified(specifier, from);
    if (found) return targets(found);
    return this.#outside(specifier, from);
  }

  /** `import a.b.*` leads to the types of a.b that the file really mentions. */
  #wildcard(specifier: string, from: string): Resolution {
    const name = specifier.slice(0, -2);
    const holder = this.#qualified(name, from); // the members of a class
    if (holder) return targets(holder);
    if (!this.#packages.has(name)) return this.#outside(specifier, from);
    const names = new Set((this.#project.facts.get(from)?.refs ?? []).flatMap((ref) => ('symbol' in ref ? ref.symbol : [])));
    const all = [...names].flatMap((symbol) => {
      const found = this.#name(symbol, from);
      return found?.way === 'wildcard' && found.via === specifier
        ? found.types.map((t) => ({ path: t.path, status: found.status, detail: found.detail ?? `${specifier} for ${symbol}` })) : [];
    });
    return { type: 'files', targets: all };
  }

  /** An import that leads to no type of this repo: a library, or something this repo lacks. */
  #outside(specifier: string, from: string): Resolution {
    const parts = specifier.replace(/\.\*$/, '').split('.');
    const depth = parts.findIndex((part) => /^[A-Z]/.test(part));
    if (depth !== -1) {
      const inside = `/${parts.slice(0, depth + 1).join('/')}.java`;
      const skipped = this.#skipped.get(path.basename(inside))?.find((file) => `/${file}`.endsWith(inside));
      if (skipped) return { type: 'file', path: skipped, status: 'CONFIRMED' };
    }
    const namespace = parts.slice(0, depth === -1 ? undefined : depth).join('.');
    const prefix = this.#prefixes.get(this.#modules.of(from)) ?? '';
    const ours = this.#packages.has(namespace) || (prefix.split('.').length > 2 && `${namespace}.`.startsWith(`${prefix}.`));
    return ours ? MISSING : { type: 'external', name: libraryOf(parts) };
  }

  // ---- Names ----

  /** Finds the type a name in a file means, following Java's rules for what hides what. */
  #name(name: string, from: string): Found | null {
    const key = `${from}\0${name}`;
    let found = this.#found.get(key);
    if (found === undefined) this.#found.set(key, found = this.#find(name, from));
    return found;
  }

  #find(name: string, from: string): Found | null {
    const [head, ...rest] = name.split('.') as [string, ...string[]];
    if (/^[a-z]/.test(head)) return this.#qualified(name, from);
    const facts = this.#project.facts.get(from);
    const own = this.#files.get(from)?.filter(({ type }) => type.name === head);
    if (own?.length) return this.#nested({ way: 'own file', types: own, status: 'CONFIRMED' }, rest);

    const inherited = this.#inherited(head, from);
    const binding = facts?.bindings.find((b) => b.local === head);
    if (binding) {
      const found = this.#qualified(binding.specifier, from);
      // `import static a.B.run` also binds a name; it only counts here when "run" is a type.
      return found && { ...this.#nested(found, rest), way: 'import' };
    }
    const namespace = facts?.namespace ?? '';
    const local = this.#pick(this.#types.get(namespace ? `${namespace}.${head}` : head) ?? [], from);
    if (inherited) return local ? { ...inherited, status: 'INFERRED', detail: `${head}, declared twice` } : inherited;
    if (local) return this.#nested({ way: 'package', ...local }, rest);

    for (const { local: star, specifier } of facts?.bindings ?? []) {
      if (star !== '*') continue;
      // A wildcard skips what is not public, which may well share its name with something from a library.
      const found = this.#pick(this.#types.get(`${specifier.slice(0, -1)}${head}`)?.filter(({ type }) => type.public) ?? [], from);
      if (found) return this.#nested({ way: 'wildcard', via: specifier, ...found }, rest);
    }
    return null;
  }

  /** Narrows Outer to Outer.Inner when that is declared too. */
  #nested(found: Found, rest: string[]): Found {
    if (rest.length === 0) return found;
    const types = found.types.map((outer) => this.#files.get(outer.path)!.find(({ type }) => type.name === [outer.type.name, ...rest].join('.')) ?? outer);
    return { ...found, types };
  }

  /** The type at the start of a full name: a.b.C for "a.b.C", "a.b.C.method" and "a.b.C.Inner.x". */
  #qualified(name: string, from: string): Found | null {
    for (let at = name; at; at = at.slice(0, Math.max(at.lastIndexOf('.'), 0))) {
      const types = this.#types.get(at);
      if (!types) continue;
      const found = this.#pick(types, from);
      if (found) return { way: 'qualified', ...found };
      // A full name is not a coincidence, so an unknown way to that module still counts, as a guess.
      const main = types.filter((t) => !t.test);
      return { way: 'qualified', types: main.length ? main : types, status: 'INFERRED', detail: `${at}, from a module this one does not list` };
    }
    return null;
  }

  /** A nested type that a superclass from this repo hands down. */
  #inherited(name: string, from: string): Found | null {
    const seen = new Set<TypeFact>();
    const queue = (this.#files.get(from) ?? []).slice();
    for (const { path: file, type } of queue) {
      if (seen.has(type) || seen.size > 50) continue;
      seen.add(type);
      for (const parent of type.supertypes) {
        if (parent === name) continue; // `class A extends B`, asking for B
        const found = parent.includes('.') || file !== from ? this.#direct(parent, file) : this.#direct(parent, from);
        for (const declared of found) {
          const member = this.#files.get(declared.path)!.find((t) => t.type.name === `${declared.type.name}.${name}`);
          if (member && declared.path !== from) return { way: 'inherited', types: [member], status: 'CONFIRMED' };
          queue.push(declared);
        }
      }
    }
    return null;
  }

  /** Like #name, but without looking at superclasses, which is what #inherited is busy with. */
  #direct(name: string, from: string): Declared[] {
    const facts = this.#project.facts.get(from);
    const [head] = name.split('.', 1) as [string];
    const own = this.#files.get(from)?.filter(({ type }) => type.name === name || type.name.endsWith(`.${name}`));
    if (own?.length) return own;
    const binding = facts?.bindings.find((b) => b.local === head);
    if (binding || /^[a-z]/.test(head)) return this.#qualified(binding?.specifier ?? name, from)?.types ?? [];
    const spaces = [facts?.namespace ?? '', ...(facts?.bindings ?? []).flatMap((b) => (b.local === '*' ? b.specifier.slice(0, -2) : []))];
    for (const space of spaces) {
      const found = this.#pick(this.#types.get(space ? `${space}.${name}` : name) ?? [], from);
      if (found) return found.types;
    }
    return [];
  }

  /**
   * Of several types with the same full name, the ones this file can see: in its own module, or in one it
   * depends on. Test code is out of reach for everything else. Its own source folder comes first.
   */
  #pick(types: Declared[], from: string): Pick<Found, 'types' | 'status' | 'detail'> | null {
    const module = this.#modules.of(from);
    const self = this.#files.get(from)?.[0];
    const inTest = self ? self.test : isTestRoot(from);
    const visible = types.filter((t) => (inTest || !t.test) && this.#modules.reaches(module, t.module));
    const near = visible.filter((t) => t.root === self?.root);
    const chosen = near.length ? near : visible;
    if (chosen.length === 0) return null;
    if (chosen.length === 1) return { types: chosen, status: 'CONFIRMED' };
    return { types: chosen, status: 'INFERRED', detail: `one of ${chosen.length} types called ${chosen[0]!.type.name}` };
  }

  // ---- Injection ----

  /** What a framework passes in for an interface is only known when it runs, so every implementation is a guess. */
  #injected(name: string, types: Declared[], from: string): Resolution {
    const implementers = this.#implementersOf();
    const inTest = this.#files.get(from)?.[0]?.test ?? false;
    const found = new Set(types.filter((t) => t.type.kind === 'interface').flatMap((t) => [...(implementers.get(t.type) ?? [])]));
    const usable = [...found].filter((t) => inTest || !t.test);
    if (usable.length === 0) return IGNORED;
    const detail = usable.length === 1 ? `implements ${name}, which is injected` : `one of ${usable.length} that implement ${name}, which is injected`;
    return { type: 'files', targets: usable.map((t) => ({ path: t.path, status: 'INFERRED', detail })) };
  }

  /** Classes behind each interface, also through other interfaces and base classes. */
  #implementersOf(): Map<TypeFact, Set<Declared>> {
    if (this.#implementers) return this.#implementers;
    const all = this.#implementers = new Map<TypeFact, Set<Declared>>();
    for (const own of this.#files.values()) {
      for (const declared of own) {
        if (declared.type.kind === 'interface' || declared.type.abstract) continue;
        const above = new Set<Declared>([declared]);
        for (const { type, path: file } of above) {
          for (const parent of type.supertypes) for (const next of this.#direct(parent, file)) above.add(next); // grows while it is read
        }
        for (const { type } of above) {
          if (type.kind === 'interface') all.set(type, (all.get(type) ?? new Set()).add(declared));
        }
      }
    }
    return all;
  }
}

function targets({ types, status, detail }: Found, shadowed?: string): Resolution {
  if (types.length === 1 && !shadowed && status === 'CONFIRMED') return { type: 'file', path: types[0]!.path, status };
  return { type: 'files', targets: types.map((t) => ({ path: t.path, status: shadowed ? 'INFERRED' : status, detail: detail ?? shadowed })) };
}

const isTestRoot = (folder: string): boolean => /(^|\/)src\/[^/]*[tT]est[^/]*\/|(^|\/)(test|tests)\//.test(folder);

/** What two package names have in common, in whole parts. */
function commonPackage(a: string, b: string): string {
  const [x, y] = [a.split('.'), b.split('.')];
  const end = x.findIndex((part, i) => part !== y[i]);
  return end === -1 ? a : x.slice(0, end).join('.');
}

/** "org.springframework" for a class deep inside Spring. Apache's projects need one more part. */
function libraryOf(parts: string[]): string {
  const names = parts.filter((part) => /^[a-z]/.test(part));
  return names.slice(0, names[0] === 'org' && names[1] === 'apache' ? 3 : 2).join('.') || parts[0]!;
}
