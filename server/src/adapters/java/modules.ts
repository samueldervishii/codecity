import path from 'node:path/posix';

export const isBuildFile = (file: string): boolean => /(^|\/)pom\.xml$|\.gradle(\.kts)?$/.test(file) && !/(^|\/)(buildSrc|node_modules)\//.test(file);

/** Part of a path that says which source set a file is in: src/main/java, src/test/java, src/integrationTest/java. */
export const SOURCE_ROOT = /(^|\/)src\/[^/]+\/java\//;

/** Maven and Gradle modules of a repo, and which of them each one can use. */
export class Modules {
  readonly #folders = new Set<string>();
  /** Module folder to the folders of the modules it depends on directly. */
  readonly #uses = new Map<string, Set<string>>();
  readonly #reach = new Map<string, Set<string>>();

  constructor(configs: ReadonlyMap<string, string>) {
    const poms = new Map<string, Pom>();
    const gradle = new Map<string, string>();
    const settings: [folder: string, text: string][] = [];
    for (const [file, text] of configs) {
      if (!isBuildFile(file)) continue;
      const folder = path.dirname(file);
      if (path.basename(file) === 'pom.xml') poms.set(folder, readPom(text));
      else if (/^settings\.gradle/.test(path.basename(file))) settings.push([folder, stripComments(text)]);
      else gradle.set(folder, `${gradle.get(folder) ?? ''}\n${stripComments(text)}`);
      this.#folders.add(folder);
    }
    this.#linkMaven(poms);
    this.#linkGradle(gradle, settings);
  }

  /** Folder of the module a file belongs to. Without a build file, whatever contains its "src". */
  of(file: string): string {
    const root = SOURCE_ROOT.exec(file);
    const own = root ? file.slice(0, root.index) || '.' : path.dirname(file);
    for (let folder = own; ; folder = path.dirname(folder)) {
      if (this.#folders.has(folder)) return folder;
      if (folder === '.') return this.#folders.size ? '.' : root ? own : '.';
    }
  }

  /** Whether code in one module can use the other, directly or through further modules. */
  reaches(from: string, to: string): boolean {
    if (from === to) return true;
    let known = this.#reach.get(from);
    if (!known) {
      known = new Set([from]);
      for (const folder of known) for (const next of this.#uses.get(folder) ?? []) known.add(next); // grows while it is read
      this.#reach.set(from, known);
    }
    return known.has(to);
  }

  #use(from: string, to: string | undefined): void {
    if (to === undefined || from === to) return;
    this.#uses.set(from, (this.#uses.get(from) ?? new Set()).add(to));
  }

  #linkMaven(poms: ReadonlyMap<string, Pom>): void {
    const byArtifact = new Map([...poms].map(([folder, pom]) => [pom.artifact, folder]));
    for (const [folder, pom] of poms) {
      // A module inherits the dependencies of its parents.
      const seen = new Set<Pom>();
      for (let at: Pom | undefined = pom; at && !seen.has(at); at = poms.get(byArtifact.get(at.parent ?? '') ?? '')) {
        seen.add(at);
        for (const artifact of at.dependencies) this.#use(folder, byArtifact.get(artifact));
      }
    }
  }

  #linkGradle(builds: ReadonlyMap<string, string>, settings: readonly [string, string][]): void {
    /** ":core:api" to its folder. Where settings.gradle says nothing, the path is the folder. */
    const projects = new Map<string, string>();
    const accessors = new Map<string, string>();
    for (const [root, text] of settings) {
      const add = (name: string, folder: string) => {
        projects.set(`${root}\0${name}`, folder);
        accessors.set(`${root}\0${camel(name.slice(1).replaceAll(':', '.'))}`, folder);
        this.#folders.add(folder);
      };
      for (const include of text.matchAll(/\binclude\b\s*\(?((?:\s*,?\s*(?:"[^"\n]*"|'[^'\n]*'))+)/g)) {
        for (const [, name] of include[1]!.matchAll(/["']:?([^"'\n]+)["']/g)) add(`:${name}`, path.join(root, name!.replaceAll(':', '/')));
      }
      for (const [, name, folder] of text.matchAll(/project\(["'](:[^"']+)["']\)\.projectDir\s*=\s*(?:new\s+File|file)\s*\([^"')]*["']([^"']+)["']/g)) {
        add(name!, path.join(root, folder!));
      }
    }
    for (const folder of this.#folders) {
      const root = nearest(folder, (at) => settings.some(([s]) => s === at)) ?? '.';
      // allprojects and subprojects blocks further up count for every module below.
      for (let at = folder; ; at = path.dirname(at)) {
        const text = builds.get(at) ?? '';
        for (const [, name] of text.matchAll(/\bproject\s*\(\s*(?:path\s*[:=]\s*)?["'](:[^"']+)["']/g)) this.#use(folder, projects.get(`${root}\0${name}`));
        for (const [, name] of text.matchAll(/\bprojects\.([\w.]+)/g)) this.#use(folder, accessors.get(`${root}\0${name}`));
        if (at === '.' || at === root) break;
      }
    }
  }
}

interface Pom { artifact: string; parent: string | null; dependencies: string[] }

function readPom(source: string): Pom {
  const text = source.replace(/<!--.*?-->/gs, '');
  const artifacts = (xml: string) => [...xml.matchAll(/<artifactId>\s*([^<]*?)\s*<\/artifactId>/g)].map((m) => m[1]!);
  const parent = /<parent>.*?<\/parent>/s.exec(text)?.[0] ?? '';
  const own = text.replace(parent, '').replace(/<(dependencyManagement|build|reporting|dependencies|profiles)>.*?<\/\1>/gs, '');
  const used = text.replace(/<(dependencyManagement|build|reporting)>.*?<\/\1>/gs, '');
  return {
    artifact: artifacts(own)[0] ?? '', parent: artifacts(parent)[0] ?? null,
    // Exclusions hold artifact ids too.
    dependencies: [...used.replace(/<exclusions>.*?<\/exclusions>/gs, '').matchAll(/<dependency>.*?<\/dependency>/gs)].flatMap((m) => artifacts(m[0])),
  };
}

const stripComments = (text: string): string => text.replace(/\/\*.*?\*\//gs, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** Gradle offers the project "core-api" as projects.coreApi. */
const camel = (name: string): string => name.replace(/[-_](\w)/g, (_, letter: string) => letter.toUpperCase());

function nearest(folder: string, matches: (folder: string) => boolean): string | null {
  for (let at = folder; ; at = path.dirname(at)) {
    if (matches(at)) return at;
    if (at === '.') return null;
  }
}
