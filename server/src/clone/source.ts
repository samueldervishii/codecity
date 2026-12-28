/** A file in the analyzed commit. Its content is only read on demand. */
export interface RepoEntry {
  path: string;
  size: number;
  type: 'file' | 'symlink' | 'submodule';
  /** Key for `read`: a git object id, or anything else a RepoSource understands. */
  id: string;
}

export interface RepoSource {
  entries: RepoEntry[];
  read(entry: RepoEntry): Promise<Buffer>;
}

/** Repo held in memory. Used by tests. */
export function memorySource(files: Record<string, string | Buffer>, extra: RepoEntry[] = []): RepoSource {
  const contents = new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text as string)]));
  return {
    entries: [
      ...[...contents].map(([path, data]): RepoEntry => ({ path, size: data.length, type: 'file', id: path })),
      ...extra,
    ],
    read: async (entry) => {
      const data = contents.get(entry.id);
      if (!data) throw new Error(`unexpected read of ${entry.path}`);
      return data;
    },
  };
}
