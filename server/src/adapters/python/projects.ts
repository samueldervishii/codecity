import path from 'node:path/posix';

export const isProjectFile = (file: string): boolean => /(^|\/)(pyproject\.toml|setup\.(py|cfg)|Pipfile|requirements[\w.-]*\.txt)$/.test(file);

export interface Project {
  folder: string;
  /** Folders where its packages start, most specific first. */
  roots: string[];
  /** Name it is installed under, and the names of what it needs. All in the same spelling. */
  name: string | null;
  needs: Set<string>;
}

/** "Flask-CORS" and "flask_cors" are the same package. */
export const spelling = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '_');

/** Every folder with a Python project file. Only a few lines of each file matter, so they are read with patterns. */
export function readProjects(configs: ReadonlyMap<string, string>): Project[] {
  const projects = new Map<string, Project>();
  for (const [file, source] of configs) {
    if (!isProjectFile(file)) continue;
    const folder = path.dirname(file);
    let project = projects.get(folder);
    if (!project) projects.set(folder, project = { folder, roots: [], name: null, needs: new Set() });
    const text = source.replace(/^\s*#.*$/gm, '');
    if (file.endsWith('.txt')) {
      for (const line of text.split('\n')) need(project, line.trim());
      continue;
    }
    project.name ??= spelling(/(?:^|[(,\s])name\s*=\s*["']?([\w.-]+)/m.exec(text)?.[1] ?? '') || null;
    for (const root of rootsIn(text)) project.roots.push(path.join(folder, root));
    if (file.endsWith('.toml') || file.endsWith('Pipfile')) readTables(text, project);
    // setup.py lists strings, setup.cfg one requirement on each indented line.
    for (const list of lists(text, /\binstall_requires\s*=\s*/g)) list.forEach((item) => need(project, item));
    for (const [, lines] of text.matchAll(/^install_requires\s*=[ \t]*\n((?:[ \t]+.*\n?)+)/gm)) lines!.split('\n').forEach((line) => need(project, line.trim()));
  }
  return [...projects.values()].map((p) => ({ ...p, roots: [...new Set([...p.roots, path.join(p.folder, 'src'), p.folder])] }));
}

/** What a pyproject.toml or Pipfile asks for: lists in some tables, one line for each package in others. */
function readTables(text: string, project: Project): void {
  for (const [, table, body] of text.matchAll(/^\[([^\]\n]+)\]\s*$(.*?)(?=^\[|(?![\s\S]))/gms)) {
    if (/^tool\.poetry\.([\w.-]*-)?([\w.-]+\.)?dependencies$|^(dev-)?packages$/.test(table!)) {
      for (const [, name] of body!.matchAll(/^\s*["']?([\w.-]+)["']?\s*=/gm)) need(project, name!);
    }
    const key = { project: /^dependencies\s*=\s*/gm, 'project.optional-dependencies': /^[\w."-]+\s*=\s*/gm, 'dependency-groups': /^[\w."-]+\s*=\s*/gm }[table!];
    if (key) for (const list of lists(body!, key)) list.forEach((item) => need(project, item));
  }
}

/** The strings of each list that follows a key. Requirements may contain brackets: "uvicorn[standard]". */
function lists(text: string, key: RegExp): string[][] {
  return [...text.matchAll(key)].map((match) => {
    const list = /^\[(?:\s|,|#.*|"[^"\n]*"|'[^'\n]*'|\{[^}\n]*\})*\]/.exec(text.slice(match.index + match[0].length))?.[0] ?? '';
    return [...list.replace(/\{[^}\n]*\}/g, '').matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)].map((m) => m[1] ?? m[2] ?? '');
  });
}

function need(project: Project, requirement: string): void {
  const name = /^([A-Za-z0-9][\w.-]*)\s*(\[[^\]]*\])?\s*($|[<>=!~;@,(\s])/.exec(requirement)?.[1];
  if (name) project.needs.add(spelling(name));
}

/** Folders that pyproject.toml, setup.cfg or setup.py name as the start of the packages. */
function rootsIn(text: string): string[] {
  const roots: string[] = [];
  const list = (value: string | undefined) => [...(value ?? '').matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!);
  for (const [, value] of text.matchAll(/^\s*(?:where|pythonpath|extraPaths|sources)\s*=\s*(\[[^\]]*\]|["'][^"'\n]*["'])/gm)) roots.push(...list(value)); // setuptools, pytest, pyright, hatch
  for (const [, value] of text.matchAll(/^\s*(?:where|pythonpath)\s*=\s*([\w./-]+)\s*$/gm)) roots.push(value!); // setup.cfg
  for (const [, value] of text.matchAll(/find_(?:namespace_)?packages\(\s*(?:where\s*=\s*)?["']([^"']+)["']/g)) roots.push(value!);
  for (const [, value] of text.matchAll(/["']{2}\s*[=:]\s*["']([^"'\n]+)["']/g)) roots.push(value!); // package_dir={"": "src"}
  for (const [, value] of text.matchAll(/^\s*package_dir\s*=\s*=\s*([\w./-]+)/gm)) roots.push(value!);
  for (const [, value] of text.matchAll(/\bfrom\s*=\s*["']([^"'\n]+)["']/g)) roots.push(value!); // poetry
  for (const [, value] of text.matchAll(/^\s*packages\s*=\s*(\[["'][^\]]*\])/gm)) roots.push(...list(value).filter((p) => p.includes('/')).map((p) => path.dirname(p))); // hatch
  return roots.filter((root) => !root.startsWith('/') && !root.includes('..') && !root.includes('*'));
}
