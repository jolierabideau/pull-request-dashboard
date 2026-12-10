import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', () => ({ readdirSync: vi.fn(), existsSync: vi.fn() }));

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import {
  defaultBranchOf,
  discoverLocalRepos,
  inScope,
  parseGitHubRemote,
  repoFromPath,
} from '../src/git/discover-repos.js';

const exec = vi.mocked(execFileSync);
const readdir = vi.mocked(readdirSync);
const exists = vi.mocked(existsSync);
// Directories that git would answer for but that have no .git of their own.
let noDotGit: Set<string>;

// Maps repo path -> origin URL. Paths absent from the map are not git repos.
// `remoteBranches` lists the origin/* branches each path has fetched.
function mockGit(
  remotes: Record<string, string>,
  heads: Record<string, string> = {},
  remoteBranches: Record<string, string[]> = {},
) {
  exec.mockImplementation(((_cmd: string, args: string[]) => {
    const path = args[1] as string;
    if (args.includes('get-url')) {
      const url = remotes[path];
      if (url === undefined) throw new Error('not a git repository');
      return `${url}\n`;
    }
    if (args.includes('symbolic-ref')) {
      const head = heads[path];
      if (head === undefined) throw new Error('no origin/HEAD');
      return `${head}\n`;
    }
    if (args.includes('rev-parse')) {
      const ref = args[args.length - 1] as string;
      const branch = ref.replace('refs/remotes/origin/', '');
      if (!(remoteBranches[path] ?? []).includes(branch)) throw new Error('unknown ref');
      return `${'0'.repeat(40)}\n`;
    }
    throw new Error('unexpected git call');
  }) as unknown as typeof execFileSync);
}

// Names ending in .txt are files and names starting with @ are symlinks.
function mockDirs(dirsByRoot: Record<string, string[]>) {
  readdir.mockImplementation(((root: string) => {
    const names = dirsByRoot[root];
    if (names === undefined) throw new Error('ENOENT');
    return names.map((name) => ({
      name,
      isDirectory: () => !name.endsWith('.txt') && !name.startsWith('@'),
      isSymbolicLink: () => name.startsWith('@'),
    }));
  }) as unknown as typeof readdirSync);
}

beforeEach(() => {
  exec.mockReset();
  readdir.mockReset();
  exists.mockReset();
  noDotGit = new Set();
  exists.mockImplementation(((p: string) => !noDotGit.has(p)) as unknown as typeof existsSync);
});

describe('parseGitHubRemote', () => {
  it.each([
    ['git@github.com:paranext/paranext-core.git', 'paranext', 'paranext-core'],
    ['https://github.com/paranext/paranext-core.git', 'paranext', 'paranext-core'],
    ['https://github.com/paranext/paranext-core', 'paranext', 'paranext-core'],
    ['ssh://git@github.com/sillsdev/libpalaso.git', 'sillsdev', 'libpalaso'],
  ])('parses %s', (url, owner, name) => {
    expect(parseGitHubRemote(url)).toEqual({ owner, name });
  });

  it.each(['https://gitlab.com/a/b.git', 'git@bitbucket.org:a/b.git', 'not a url', ''])(
    'returns null for %s',
    (url) => {
      expect(parseGitHubRemote(url)).toBeNull();
    },
  );
});

describe('inScope', () => {
  it('matches an org case-insensitively', () => {
    expect(inScope('Paranext', 'x', { orgs: ['paranext'], repos: [] })).toBe(true);
  });

  it('matches a repo case-insensitively', () => {
    expect(inScope('sillsdev', 'fieldworks', { orgs: [], repos: ['SILLSDEV/FieldWorks'] })).toBe(
      true,
    );
  });

  it('rejects a different repo of the same owner', () => {
    expect(inScope('sillsdev', 'libpalaso', { orgs: [], repos: ['sillsdev/fieldworks'] })).toBe(
      false,
    );
  });
});

describe('defaultBranchOf', () => {
  it('strips origin/ from symbolic-ref output', () => {
    mockGit({}, { [join('r', 'a')]: 'origin/master' });
    expect(defaultBranchOf(join('r', 'a'))).toBe('master');
  });

  it('falls back to main when the command throws', () => {
    mockGit({});
    expect(defaultBranchOf(join('r', 'a'))).toBe('main');
  });

  it('falls back to master when there is no origin/HEAD and only origin/master exists', () => {
    mockGit({}, {}, { p: ['master', 'feature'] });
    expect(defaultBranchOf('p')).toBe('master');
  });

  it('prefers main when there is no origin/HEAD and both exist', () => {
    mockGit({}, {}, { p: ['master', 'main'] });
    expect(defaultBranchOf('p')).toBe('main');
  });

  it('runs git quietly with an argument array', () => {
    mockGit({}, { p: 'origin/main' });
    defaultBranchOf('p');
    expect(exec).toHaveBeenCalledWith(
      'git',
      ['-C', 'p', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'],
      expect.objectContaining({ encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  });
});

describe('repoFromPath', () => {
  it('returns identity, path and default branch', () => {
    mockGit({ p: 'git@github.com:Paranext/Core.git' }, { p: 'origin/develop' });
    expect(repoFromPath('p')).toEqual({
      owner: 'Paranext',
      name: 'Core',
      repoPath: 'p',
      defaultBranch: 'develop',
    });
  });

  it('returns null for a non-git directory or a non-GitHub remote', () => {
    mockGit({ q: 'https://gitlab.com/a/b.git' });
    expect(repoFromPath('p')).toBeNull();
    expect(repoFromPath('q')).toBeNull();
  });
});

describe('discoverLocalRepos', () => {
  const root = join('dev', 'work');

  it('keeps every clone under a root that is in an org', () => {
    mockDirs({ [root]: ['core', 'ext'] });
    mockGit({
      [join(root, 'core')]: 'https://github.com/paranext/paranext-core.git',
      [join(root, 'ext')]: 'https://github.com/paranext/paranext-extensions.git',
    });
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()].sort()).toEqual([
      'paranext/paranext-core',
      'paranext/paranext-extensions',
    ]);
    expect(found.get('paranext/paranext-core')).toEqual({
      repoPath: join(root, 'core'),
      defaultBranch: 'main',
    });
  });

  it('drops scanned clones owned outside the scope', () => {
    mockDirs({ [root]: ['mine', 'other'] });
    mockGit({
      [join(root, 'mine')]: 'https://github.com/paranext/a.git',
      [join(root, 'other')]: 'https://github.com/someone/b.git',
    });
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()]).toEqual(['paranext/a']);
  });

  it('with only repos in scope, keeps just the named repo from a root', () => {
    mockDirs({ [root]: ['paranext-core', 'paranext-extensions'] });
    mockGit({
      [join(root, 'paranext-core')]: 'https://github.com/paranext/paranext-core.git',
      [join(root, 'paranext-extensions')]: 'https://github.com/paranext/paranext-extensions.git',
    });
    const found = discoverLocalRepos([root], [], { orgs: [], repos: ['paranext/paranext-core'] });
    expect([...found.keys()]).toEqual(['paranext/paranext-core']);
  });

  it('keeps an explicit path unconditionally', () => {
    const p = join('elsewhere', 'ext');
    mockDirs({});
    mockGit({ [p]: 'https://github.com/paranext/paranext-extensions.git' });
    const found = discoverLocalRepos([], [p], { orgs: [], repos: ['paranext/paranext-core'] });
    expect([...found.keys()]).toEqual(['paranext/paranext-extensions']);
  });

  it('lets an explicit path win over a root for the same repo', () => {
    const explicit = join('elsewhere', 'core');
    mockDirs({ [root]: ['core'] });
    mockGit({
      [join(root, 'core')]: 'https://github.com/paranext/paranext-core.git',
      [explicit]: 'git@github.com:paranext/paranext-core.git',
    });
    const found = discoverLocalRepos([root], [explicit], { orgs: ['paranext'], repos: [] });
    expect(found.size).toBe(1);
    expect(found.get('paranext/paranext-core')?.repoPath).toBe(explicit);
  });

  it('skips subdirectories that are not git repos and non-directories', () => {
    mockDirs({ [root]: ['plain', 'notes.txt', 'core'] });
    mockGit({ [join(root, 'core')]: 'https://github.com/paranext/c.git' });
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()]).toEqual(['paranext/c']);
  });

  it('skips a root subdirectory with no .git even if git would answer for it', () => {
    mockDirs({ [root]: ['sub', 'core'] });
    mockGit({
      [join(root, 'sub')]: 'https://github.com/paranext/parent.git',
      [join(root, 'core')]: 'https://github.com/paranext/c.git',
    });
    noDotGit.add(join(root, 'sub', '.git'));
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()]).toEqual(['paranext/c']);
  });

  it('scans a symlinked clone under a root', () => {
    mockDirs({ [root]: ['@core'] });
    mockGit({ [join(root, '@core')]: 'https://github.com/paranext/c.git' });
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()]).toEqual(['paranext/c']);
  });

  it('treats remotes that differ only in case as one repo, the explicit path winning', () => {
    const explicit = join('elsewhere', 'core');
    mockDirs({ [root]: ['core'] });
    mockGit({
      [join(root, 'core')]: 'git@github.com:Paranext/Paranext-Core.git',
      [explicit]: 'https://github.com/paranext/paranext-core.git',
    });
    const found = discoverLocalRepos([root], [explicit], { orgs: ['paranext'], repos: [] });
    expect([...found.keys()]).toEqual(['paranext/paranext-core']);
    expect(found.get('paranext/paranext-core')?.repoPath).toBe(explicit);
  });

  it('runs git only for folders the cache has not seen', () => {
    const cache = new Map();
    mockDirs({ [root]: ['core'] });
    mockGit({ [join(root, 'core')]: 'https://github.com/paranext/c.git' });
    discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] }, cache);
    exec.mockClear();
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] }, cache);
    expect([...found.keys()]).toEqual(['paranext/c']);
    expect(exec).not.toHaveBeenCalled();
  });

  it('does not cache a folder that is not a clone yet', () => {
    const cache = new Map();
    mockDirs({ [root]: ['core'] });
    mockGit({});
    expect(discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] }, cache).size).toBe(0);
    mockGit({ [join(root, 'core')]: 'https://github.com/paranext/c.git' });
    const found = discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] }, cache);
    expect([...found.keys()]).toEqual(['paranext/c']);
  });

  it('skips a root that does not exist without throwing', () => {
    mockDirs({});
    mockGit({});
    expect(() => discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] })).not.toThrow();
    expect(discoverLocalRepos([root], [], { orgs: ['paranext'], repos: [] }).size).toBe(0);
  });
});
