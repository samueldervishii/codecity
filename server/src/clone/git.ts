import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../config.ts';
import { UserError } from '../errors.ts';
import type { RepoEntry, RepoSource } from './source.ts';

/**
 * The repo is cloned bare, so its files are never written to disk: contents are
 * read straight from git objects. That leaves no symlinks to follow, no hooks,
 * no checkout filters and nothing that could be executed.
 */
export async function withClone<T>(
  url: string,
  config: Config,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
  use: (source: RepoSource, commit: string) => Promise<T>,
): Promise<T> {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'codeverse-'));
  try {
    const repo = path.join(temp, 'repo.git');
    await clone(url, repo, temp, config, signal, onProgress);
    const commit = (await run(['-C', repo, 'rev-parse', 'HEAD'], temp, signal)).trim();
    const entries = parseTree(await run(['-C', repo, 'ls-tree', '-r', '-l', '-z', 'HEAD'], temp, signal));
    const reader = blobReader(repo, temp, signal);
    try {
      return await use({ entries, read: (entry) => reader.read(entry.id) }, commit);
    } finally {
      reader.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Commit the default branch points at, without cloning. */
export async function remoteHead(url: string, signal: AbortSignal): Promise<string> {
  let output: string;
  try {
    output = await run(['ls-remote', url, 'HEAD'], os.tmpdir(), AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
  } catch (error) {
    signal.throwIfAborted();
    throw explain(error);
  }
  const sha = /^([0-9a-f]{40,64})\s/.exec(output)?.[1];
  if (!sha) throw new UserError('This repository is empty.');
  return sha;
}

async function clone(
  url: string, repo: string, home: string, config: Config, signal: AbortSignal, onProgress: (percent: number) => void,
): Promise<void> {
  let stopped: string | undefined;
  const child = git(['clone', '--bare', '--depth=1', '--single-branch', '--no-tags', '--template=', '--progress', url, repo], home);
  const stop = (reason: string) => {
    stopped ??= reason;
    kill(child);
  };
  const timer = setTimeout(() => stop(`Cloning took longer than ${config.cloneTimeoutMs / 1000} s.`), config.cloneTimeoutMs);
  const tooLarge = `This repository is larger than the ${Math.round(config.maxCloneBytes / 1024 / 1024)} MB limit.`;
  // git has no size limit for clones, so watch the folder grow.
  const watcher = setInterval(async () => {
    if (await folderSize(repo) > config.maxCloneBytes) stop(tooLarge);
  }, 250);
  const onAbort = () => stop('cancelled');
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await finished(child, (text) => {
      const percent = [...text.matchAll(/Receiving objects:\s+(\d+)%/g)].at(-1)?.[1];
      if (percent) onProgress(Number(percent));
    });
    if (await folderSize(repo) > config.maxCloneBytes) stopped = tooLarge;
  } catch (error) {
    if (!stopped) throw explain(error);
  } finally {
    clearTimeout(timer);
    clearInterval(watcher);
    signal.removeEventListener('abort', onAbort);
  }
  signal.throwIfAborted();
  if (stopped) throw new UserError(stopped);
}

/** `git ls-tree -r -l -z` output: "<mode> <type> <id> <size>\t<path>\0". */
export function parseTree(output: string): RepoEntry[] {
  const entries: RepoEntry[] = [];
  for (const record of output.split('\0')) {
    const match = /^(\d+) (\w+) ([0-9a-f]+)\s+(\d+|-)\t([\s\S]+)$/.exec(record);
    if (!match) continue;
    const [, mode, type, id, size, file] = match as unknown as [string, string, string, string, string, string];
    entries.push({
      path: file,
      id,
      size: size === '-' ? 0 : Number(size),
      type: type === 'commit' ? 'submodule' : mode === '120000' ? 'symlink' : 'file',
    });
  }
  return entries;
}

/** Reads blobs one after another through a single `git cat-file --batch` process. */
function blobReader(repo: string, home: string, signal: AbortSignal) {
  const child = git(['-C', repo, 'cat-file', '--batch'], home);
  const output = child.stdout![Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  let failure: Error | undefined;
  child.on('error', (error) => { failure = error; });
  child.stdin!.on('error', (error) => { failure = error; });
  const onAbort = () => kill(child);
  signal.addEventListener('abort', onAbort, { once: true });

  let buffer: Buffer = Buffer.alloc(0);
  const more = async (): Promise<void> => {
    const next = await output.next();
    signal.throwIfAborted();
    if (next.done) throw failure ?? new Error('git cat-file ended early');
    buffer = buffer.length ? Buffer.concat([buffer, next.value]) : next.value;
  };
  return {
    async read(id: string): Promise<Buffer> {
      child.stdin!.write(`${id}\n`);
      let end: number;
      while ((end = buffer.indexOf(10)) === -1) await more();
      const header = buffer.toString('utf8', 0, end);
      const size = Number(/^[0-9a-f]+ blob (\d+)$/.exec(header)?.[1] ?? Number.NaN);
      if (Number.isNaN(size)) throw new Error(`git cat-file: ${header}`);
      const start = end + 1;
      while (buffer.length < start + size + 1) await more();
      const data = buffer.subarray(start, start + size);
      buffer = buffer.subarray(start + size + 1);
      return data;
    },
    close() {
      signal.removeEventListener('abort', onAbort);
      child.stdin!.end();
      kill(child);
    },
  };
}

/**
 * Runs git without the user's configuration, credentials or prompts, so only
 * public repos work and nothing on this machine changes how git behaves.
 */
function git(args: string[], home: string): ChildProcess {
  const child = spawn('git', args, {
    detached: process.platform !== 'win32', // own process group, so helpers are killed too
    stdio: 'pipe',
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HTTPS_PROXY: process.env.HTTPS_PROXY ?? process.env.https_proxy,
      HOME: home, // hides ~/.netrc
      LC_ALL: 'C',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: 'https',
    },
  });
  return child;
}

function kill(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') child.kill('SIGKILL');
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    // It ended in the meantime.
  }
}

function finished(child: ChildProcess, onStderr?: (text: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdout: Buffer[] = [];
    let stderr = '';
    child.stdout!.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-4000);
      onStderr?.(text);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString('utf8'));
      else reject(new Error(stderr.trim() || `git exited with ${code}`));
    });
  });
}

async function run(args: string[], home: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const child = git(args, home);
  const onAbort = () => kill(child);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await finished(child);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function explain(error: unknown): Error {
  const text = error instanceof Error ? error.message : String(error);
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new UserError('git is not installed or not on the PATH.');
  if (/could not read Username|not found|Authentication failed|terminal prompts disabled/i.test(text)) {
    return new UserError('Repository not found, or it is private.');
  }
  if (/Could not resolve host|unable to access|Failed to connect/i.test(text)) {
    return new UserError('Could not reach GitHub. Check your connection.');
  }
  return new Error(`git failed: ${text}`);
}

async function folderSize(folder: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) total += (await stat(path.join(entry.parentPath, entry.name)).catch(() => ({ size: 0 }))).size;
  }
  return total;
}
