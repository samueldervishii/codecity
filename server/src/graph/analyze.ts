import path from 'node:path/posix';
import { type CityGraph, type FileNode, type JobPhase, OTHER_LANGUAGE, SCHEMA_VERSION } from '@codeverse/shared';
import { adapters, ANALYZER_VERSION } from '../adapters/index.ts';
import type { FileFacts, LanguageAdapter } from '../adapters/types.ts';
import { ParseFailure } from '../adapters/types.ts';
import type { RepoRef } from '../clone/url.ts';
import type { RepoSource } from '../clone/source.ts';
import type { Config } from '../config.ts';
import { UserError } from '../errors.ts';
import { countLoc, hasGeneratedHeader, looksMinified } from '../scan/rules.ts';
import { link } from './link.ts';
import { compare, selectFiles } from './scan.ts';
import { foldersFor } from './folders.ts';

const MAX_CONFIG_BYTES = 256 * 1024;

export type Progress = (phase: JobPhase, done: number, total: number) => void;

/** Turns the files of one commit into a city graph. Knows nothing about git or HTTP. */
export async function analyzeSource(
  source: RepoSource, repo: RepoRef, commit: string, includeTests: boolean, config: Config,
  onProgress: Progress = () => {},
): Promise<CityGraph> {
  onProgress('scanning', 0, 0);
  const { candidates, skipped, sourcePaths } = selectFiles(source.entries, adapters, includeTests);
  if (candidates.length > config.maxSourceFiles) {
    throw new UserError(`This repository has ${candidates.length} source files; the limit is ${config.maxSourceFiles}.`);
  }
  candidates.sort((a, b) => compare(a.entry.path, b.entry.path));
  await Promise.all(adapters.map((adapter) => adapter.init()));

  const files: FileNode[] = [];
  const facts = new Map<string, FileFacts>();
  const owners = new Map<string, LanguageAdapter>();
  /** Generated API clients that were kept, and generated files that may lead to one. */
  const clients = new Set<string>();
  const generatedFiles: { node: FileNode; text: string; adapter: LanguageAdapter }[] = [];
  let done = 0;

  const read = (node: FileNode, text: string, adapter: LanguageAdapter) => {
    const found = adapter.parse({ path: node.id, text }, config.parseTimeoutMs);
    facts.set(node.id, found);
    owners.set(node.id, adapter);
    node.language = adapter.language.id;
    node.metrics = { loc: countLoc(text), functions: found.functions.length, complexity: found.complexity };
    node.classes = found.classes;
    node.functions = found.functions;
    node.routes = found.routes.map(({ method, path: route, line }) => ({ method, path: route, line }));
    if (found.syntaxErrors) node.warning = `partly parsed: ${found.syntaxErrors} syntax error${found.syntaxErrors === 1 ? '' : 's'}`;
    files.push(node);
  };

  for (const { entry, adapter, generated } of candidates) {
    onProgress('parsing', done++, candidates.length);
    const node = emptyNode(entry.path);
    const giveUp = (warning: string) => {
      node.warning = warning;
      skipped.add(entry.path, warning);
      files.push(node);
    };
    if (entry.size > config.maxFileBytes) {
      giveUp(`too large to analyze (${Math.round(entry.size / 1024)} KB)`);
      continue;
    }
    const data = await source.read(entry);
    if (data.includes(0)) {
      giveUp('binary content');
      continue;
    }
    const text = data.toString('utf8').replace(/^\uFEFF/, '');
    if (looksMinified(text)) {
      skipped.add(entry.path, 'minified');
      continue;
    }
    if (generated || hasGeneratedHeader(text)) {
      if (!adapter?.isGeneratedClient?.(text)) {
        if (adapter) generatedFiles.push({ node, text, adapter });
        else skipped.add(entry.path, 'generated');
        continue;
      }
      clients.add(withoutExtension(entry.path));
    }
    node.metrics.loc = countLoc(text);
    if (!adapter) {
      files.push(node);
      continue;
    }
    try {
      read(node, text, adapter);
    } catch (error) {
      giveUp(`could not be parsed: ${error instanceof ParseFailure ? error.message : 'analyzer error'}`);
      if (!(error instanceof ParseFailure)) console.error(`Analyzer error in ${entry.path}:`, error);
    }
  }

  // Pages import a generated client through its generated index file, so keep that one too.
  for (const { node, text, adapter } of generatedFiles) {
    const nextToClient = [...clients].some((client) => path.dirname(client) === node.parent);
    try {
      const leads = nextToClient && adapter.parse({ path: node.id, text }, config.parseTimeoutMs)
        .exports.some((e) => e.from && clients.has(withoutExtension(path.join(node.parent, e.from))));
      if (leads) read(node, text, adapter);
      else skipped.add(node.id, 'generated');
    } catch {
      skipped.add(node.id, 'generated');
    }
  }
  files.sort((a, b) => compare(a.id, b.id));

  onProgress('linking', 0, 0);
  const configs = new Map<string, string>();
  for (const entry of source.entries) {
    if (entry.type !== 'file' || entry.size > MAX_CONFIG_BYTES || !adapters.some((a) => a.isConfigFile?.(entry.path))) continue;
    configs.set(entry.path, (await source.read(entry)).toString('utf8'));
  }
  const paths = new Set(source.entries.filter((e) => e.type === 'file').map((e) => e.path));
  const { edges, unresolved } = link(files, owners, { paths, configs, facts }, sourcePaths);

  return {
    schemaVersion: SCHEMA_VERSION,
    analyzerVersion: ANALYZER_VERSION,
    repo: { owner: repo.owner, name: repo.name, url: repo.url, commit },
    options: { includeTests },
    languages: [...adapters.map((a) => a.language), OTHER_LANGUAGE].map((language) => {
      const own = files.filter((f) => f.language === language.id);
      return { ...language, files: own.length, loc: own.reduce((sum, f) => sum + (f.metrics.loc ?? 0), 0) };
    }).filter((language) => language.files > 0),
    nodes: [...foldersFor(files, repo.name), ...files],
    edges,
    skipped: skipped.list(),
    unresolved,
  };
}

const withoutExtension = (file: string): string => file.replace(/\.[cm]?[jt]sx?$/, '');

const emptyNode = (file: string): FileNode => ({
  kind: 'file', id: file, name: path.basename(file), parent: path.dirname(file), language: OTHER_LANGUAGE.id,
  metrics: { loc: null, functions: null, complexity: null },
  classes: [], functions: [], routes: [], httpCalls: [], externals: [], warning: null,
});
