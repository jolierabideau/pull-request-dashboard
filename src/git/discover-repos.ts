import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export type RepoScope = { orgs: string[]; repos: string[] };

export type LocalRepo = { repoPath: string; defaultBranch: string };

const QUIET: ExecFileSyncOptionsWithStringEncoding = {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
};

// Handles scp-style (git@github.com:o/n.git) and URL forms (https://, ssh://).
const GITHUB_REMOTE = /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?|[^@/\s]+@)github\.com[:/]([^/\s]+)\/([^/\s]+)$/i;

export function parseGitHubRemote(url: string): { owner: string; name: string } | null {
  const cleaned = url.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const match = GITHUB_REMOTE.exec(cleaned);
  if (!match) return null;
  const [, owner, name] = match;
  if (!owner || !name) return null;
  return { owner, name };
}

export function inScope(owner: string, name: string, scope: RepoScope): boolean {
  const o = owner.toLowerCase();
  const full = `${o}/${name.toLowerCase()}`;
  return (
    scope.orgs.some((org) => org.toLowerCase() === o) ||
    scope.repos.some((repo) => repo.toLowerCase() === full)
  );
}

const hasRemoteBranch = (repoPath: string, branch: string): boolean => {
  try {
    execFileSync(
      'git',
      ['-C', repoPath, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`],
      QUIET,
    );
    return true;
  } catch {
    return false;
  }
};

export function defaultBranchOf(repoPath: string): string {
  try {
    const out = execFileSync(
      'git',
      ['-C', repoPath, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'],
      QUIET,
    );
    const branch = out.trim().replace(/^origin\//, '');
    if (branch !== '') return branch;
  } catch {
    // Only `git clone` sets origin/HEAD; a repo that was `git init`ed and pushed has none.
  }
  if (!hasRemoteBranch(repoPath, 'main') && hasRemoteBranch(repoPath, 'master')) return 'master';
  return 'main';
}

export type ResolvedRepo = { owner: string; name: string; repoPath: string; defaultBranch: string };

export function repoFromPath(repoPath: string): ResolvedRepo | null {
  try {
    const url = execFileSync('git', ['-C', repoPath, 'remote', 'get-url', 'origin'], QUIET);
    const parsed = parseGitHubRemote(url);
    if (!parsed) return null;
    return { ...parsed, repoPath, defaultBranch: defaultBranchOf(repoPath) };
  } catch {
    return null;
  }
}

/**
 * `cache` maps a folder to what it resolved to, so a caller that scans
 * repeatedly only runs git for folders it has not seen. Misses are not cached,
 * so a folder that becomes a clone later is picked up.
 */
export function discoverLocalRepos(
  roots: string[],
  paths: string[],
  scope: RepoScope,
  cache: Map<string, ResolvedRepo> = new Map(),
): Map<string, LocalRepo> {
  const found = new Map<string, LocalRepo>();

  const resolve = (dir: string): ResolvedRepo | null => {
    const cached = cache.get(dir);
    if (cached) return cached;
    const repo = repoFromPath(dir);
    if (repo) cache.set(dir, repo);
    return repo;
  };

  // GitHub names are case-insensitive, so two spellings of one repo are one entry.
  const keep = (repo: ResolvedRepo): void => {
    const key = `${repo.owner}/${repo.name}`;
    for (const existing of found.keys()) {
      if (existing.toLowerCase() === key.toLowerCase()) found.delete(existing);
    }
    found.set(key, { repoPath: repo.repoPath, defaultBranch: repo.defaultBranch });
  };

  for (const root of roots) {
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      // A symlinked clone is a link, not a directory, to withFileTypes.
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const dir = join(root, entry.name);
      // A plain folder inside some other repo would resolve to that repo's origin.
      // `.git` is a file in worktrees, so existsSync covers both.
      if (!existsSync(join(dir, '.git'))) continue;
      const repo = resolve(dir);
      if (!repo || !inScope(repo.owner, repo.name, scope)) continue;
      keep(repo);
    }
  }

  for (const path of paths) {
    const repo = resolve(path);
    if (repo) keep(repo);
  }

  return found;
}
