import path from 'node:path/posix';
import type { SkippedEntry } from '@codeverse/shared';
import type { LanguageAdapter } from '../adapters/types.ts';
import type { RepoEntry } from '../clone/source.ts';
import { isOtherSource, judgePath } from '../scan/rules.ts';

export interface Candidate { entry: RepoEntry; adapter: LanguageAdapter | null; generated: boolean }

/** Sorts repo entries into files to analyze and files to skip. Reads no contents. */
export function selectFiles(entries: RepoEntry[], adapters: LanguageAdapter[], includeTests: boolean) {
  const byExtension = new Map(adapters.flatMap((adapter) => adapter.extensions.map((e) => [e, adapter] as const)));
  const candidates: Candidate[] = [];
  const skipped = new Skipped();
  /** Every source file of the repo, skipped or not. */
  const sourcePaths = new Set<string>();
  for (const entry of entries) {
    const adapter = byExtension.get(path.extname(entry.path).toLowerCase()) ?? null;
    if (entry.type === 'submodule') {
      skipped.add(entry.path, 'git submodule');
      continue;
    }
    if (!adapter && !isOtherSource(entry.path)) continue; // docs, images, data
    sourcePaths.add(entry.path);
    const verdict = judgePath(entry.path, includeTests, adapter?.testFile);
    if (!verdict.keep) skipped.add(verdict.folder ?? entry.path, verdict.reason);
    else if (entry.type === 'symlink') skipped.add(entry.path, 'symbolic link');
    else candidates.push({ entry, adapter, generated: verdict.generated });
  }
  return { candidates, skipped, sourcePaths };
}

export class Skipped {
  readonly #entries = new Map<string, SkippedEntry>();

  add(path: string, reason: string): void {
    const known = this.#entries.get(path);
    if (known) known.files++;
    else this.#entries.set(path, { path, reason, files: 1 });
  }

  list(): SkippedEntry[] {
    return [...this.#entries.values()].sort((a, b) => compare(a.path, b.path));
  }
}

/** Locale-independent order, so the same commit gives the same graph on every machine. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
