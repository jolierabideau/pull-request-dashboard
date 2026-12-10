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

export function defaultBranchOf(repoPath: string): string {
  try {
    const out = execFileSync(
      'git',
      ['-C', repoPath, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'],
      QUIET,
    );
    const branch = out.trim().replace(/^origin\//, '');
    return branch === '' ? 'main' : branch;
  } catch {
    return 'main';
  }
}

export function repoFromPath(
  repoPath: string,
): { owner: string; name: string; repoPath: string; defaultBranch: string } | null {
  try {
    const url = execFileSync('git', ['-C', repoPath, 'remote', 'get-url', 'origin'], QUIET);
    const parsed = parseGitHubRemote(url);
    if (!parsed) return null;
    return { ...parsed, repoPath, defaultBranch: defaultBranchOf(repoPath) };
  } catch {
    return null;
  }
}

export function discoverLocalRepos(
  roots: string[],
  paths: string[],
  scope: RepoScope,
): Map<string, LocalRepo> {
  const found = new Map<string, LocalRepo>();

  for (const root of roots) {
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = join(root, entry.name);
      // A plain folder inside some other repo would resolve to that repo's origin.
      // `.git` is a file in worktrees, so existsSync covers both.
      if (!existsSync(join(dir, '.git'))) continue;
      const repo = repoFromPath(dir);
      if (!repo || !inScope(repo.owner, repo.name, scope)) continue;
      found.set(`${repo.owner}/${repo.name}`, {
        repoPath: repo.repoPath,
        defaultBranch: repo.defaultBranch,
      });
    }
  }

  for (const path of paths) {
    const repo = repoFromPath(path);
    if (!repo) continue;
    found.set(`${repo.owner}/${repo.name}`, {
      repoPath: repo.repoPath,
      defaultBranch: repo.defaultBranch,
    });
  }

  return found;
}
