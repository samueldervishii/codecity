import { UserError } from '../errors.ts';

export interface RepoRef { owner: string; name: string; url: string }

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const HELP = 'Enter a public repository URL like https://github.com/owner/repo';

/** Accepts only https://github.com/{owner}/{repo}, with an optional ".git" or final slash. */
export function parseRepoUrl(input: unknown): RepoRef {
  if (typeof input !== 'string') throw new UserError(HELP);
  const match = /^https:\/\/github\.com\/([^/?#\s]+)\/([^/?#\s]+)\/?$/.exec(input.trim());
  const owner = match?.[1] ?? '';
  const name = (match?.[2] ?? '').replace(/\.git$/, '');
  if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') throw new UserError(HELP);
  return { owner, name, url: `https://github.com/${owner}/${name}` };
}
