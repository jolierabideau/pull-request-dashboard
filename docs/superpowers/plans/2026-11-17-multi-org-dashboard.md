# Multi-org PR Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the dashboard cover every repo across a configured list of GitHub orgs and/or individual repos, with a local-branch list assembled from clones discovered on disk. Listing a single repo is how a user turns multi-org off.

**Architecture:** `config.json` trades `owner`/`name`/`repoPath`/`scope` for `orgs[]`, `repos[]`, `localRepoRoots[]` and `localRepoPaths[]`. A new `src/git/discover-repos.ts` resolves clone directories to `owner/name` via their `origin` remote, filtering scanned roots to the configured orgs and repos. The search helper joins orgs and repos into one `org:a org:b repo:c/d` query. Everything downstream of PR identity is already repo-aware from PR #5 and does not change.

**Tech Stack:** TypeScript (ESM, `.js` import specifiers), Node, Fastify, better-sqlite3, React, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-17-multi-org-dashboard-design.md`

**Prerequisite:** start from `main` after the unmerged `pr-5` follow-up commits (`a7f8f2f`..`8baba8f`) have landed there as their own PR. Line numbers below are approximate; locate code by the names given.

## Global Constraints

- ESM project: every relative import ends in `.js`, including from tests.
- Tests are Vitest: `import { describe, expect, it } from 'vitest'`, run with `npm test`.
- Typecheck with `npm run typecheck` — it must pass at the end of every task.
- Windows is supported: never assume POSIX path separators. Use `node:path`.
- Git subprocesses use `execFileSync` with an argument array, matching `src/git/branches.ts`. Never build a shell string.
- Discovery never throws. Any unreadable, non-git, or non-GitHub directory is skipped silently.
- Scope matching against `orgs` and `repos` is case-insensitive (GitHub logins and repo names are). The scope string sent to GitHub keeps the user's casing.
- Repo identity is the string `` `${owner}/${name}` `` throughout; PR identity is `prKey(repo, number)` from `src/pr-key.ts`.

## Review Focus

Input classes the spec implies that no task's happy path exercises. Each has a test pinned to the task that owns the code.

1. A scanned root that does not exist, or is a file rather than a directory — `discoverLocalRepos` must skip it, not crash the poll (Task 2).
2. A subdirectory whose `origin` is a non-GitHub host, e.g. GitLab or a corporate Gitea — must be dropped, not parsed into a bogus `owner/name` (Task 2).
3. A clone whose `origin/HEAD` ref is absent (never fetched) — `defaultBranchOf` must fall back to `'main'` rather than throw or return an empty string (Task 2).
4. An upgraded `config.json` still carrying `owner`/`name`/`repoPath`/`scope` — must hard-fail with an upgrade message, never start with a silently empty branch list (Task 1).
5. A search that returns exactly 50 results — the GitHub cap — must tell the user the list is partial rather than silently dropping PRs (Task 5).
6. Two clones that both have a branch of the same name — both must survive into the board, and the React list key must not collide (Tasks 5 and 7).
7. Single-repo setup (`repos` only, no `orgs`) with a scanned root holding sibling clones from the same org — only the listed repo's clone may appear (Task 2).

---

### Task 1: Config shape and validation

**Files:**
- Modify: `src/types.ts` (the `Config` interface, ~line 118-130)
- Modify: `src/config.ts`
- Modify: `config.example.json`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces: `Config` with `orgs?: string[]`, `repos?: string[]`, `localRepoRoots?: string[]`, `localRepoPaths?: string[]`, `homeRepo?: string`; `owner`, `name`, `repoPath` and `scope` removed. `Scope` type deleted.

- [ ] **Step 1: Write the failing tests**

Replace the `valid` fixture's `repoPath`/`owner`/`name` with `orgs: ['paranext', 'sillsdev']`. Delete the two `scope` tests. Add:

```ts
it('rejects a config that names no orgs and no repos', () => {
  expect(() => loadConfig(write({ ...valid, orgs: [] }))).toThrow(/orgs.*repos|repos.*orgs/);
  const { orgs: _drop, ...noScope } = valid;
  expect(() => loadConfig(write(noScope))).toThrow(/orgs.*repos|repos.*orgs/);
});
it('accepts a single-repo config with no orgs', () => {
  const { orgs: _drop, ...rest } = valid;
  expect(loadConfig(write({ ...rest, repos: ['paranext/paranext-core'] })).repos)
    .toEqual(['paranext/paranext-core']);
});
it('accepts orgs and repos together', () => {
  expect(() => loadConfig(write({ ...valid, repos: ['sillsdev/fieldworks'] }))).not.toThrow();
});
it.each(['paranext', 'a/b/c', '/x', 'x/'])('rejects repos entry %s', (r) => {
  expect(() => loadConfig(write({ ...valid, repos: [r] }))).toThrow(/repos/);
});
it('tells a legacy single-repo config exactly what to write instead', () => {
  expect(() => loadConfig(write({ ...valid, owner: 'paranext', name: 'paranext-core', repoPath: tmpdir() })))
    .toThrow(/"repos": \["paranext\/paranext-core"\]/);
});
it.each(['name', 'repoPath', 'scope'])('rejects legacy key %s', (key) => {
  expect(() => loadConfig(write({ ...valid, [key]: 'x' }))).toThrow();
});
it('rejects a localRepoRoots entry that does not exist', () => {
  expect(() => loadConfig(write({ ...valid, localRepoRoots: ['/no/such/dir'] }))).toThrow(/localRepoRoots/);
});
it('accepts a config with neither roots nor paths', () => {
  expect(loadConfig(write(valid)).localRepoRoots).toBeUndefined();
});
it('rejects a homeRepo that is not owner/name', () => {
  expect(() => loadConfig(write({ ...valid, homeRepo: 'paranext' }))).toThrow(/homeRepo/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/config.test.ts`
Expected: FAIL — the legacy keys are still accepted and `orgs` is not validated.

- [ ] **Step 3: Update `Config` in `src/types.ts`**

Remove `owner`, `name`, `repoPath`, `scope` and the `Scope` type. Add the five new fields with doc comments taken from the spec's "Config shape" section.

- [ ] **Step 4: Update `loadConfig` in `src/config.ts`**

`REQUIRED` becomes `['me', 'botLogins', 'pollIntervalMs', 'staleAfterHours']`. Delete the `scope` validation and the `existsSync(repoPath)` check. Add, in this order: legacy-key rejection for `owner`/`name`/`repoPath`/`scope` naming `orgs`, `repos` and `localRepoRoots`, and — when `owner` and `name` are present — spelling out `"repos": ["<owner>/<name>"]` and, when `repoPath` is present, `"localRepoPaths": ["<repoPath>"]` with the found values filled in; `orgs` and `repos`, each if present, must be arrays, every `orgs` entry passing `isGithubName` from `./server/params.js` and every `repos` entry being exactly two `isGithubName`-valid segments joined by `/`; `orgs` and `repos` together must hold at least one entry, else throw naming both; every present entry of `localRepoRoots` and `localRepoPaths` must pass `existsSync`, with the failing key and path in the message; `homeRepo`, if present, must match `owner/name`.

- [ ] **Step 5: Update `config.example.json`**

Drop `repoPath`/`owner`/`name`/`scope`. Add `"orgs": ["paranext", "sillsdev"]`, `"repos": []` and `"localRepoRoots": ["<absolute path to the folder holding your clones>"]`. Keep the existing placeholder-`<…>` convention, which `loadConfig` already rejects as unedited.

- [ ] **Step 6: Run tests and typecheck**

Run: `npx vitest run tests/config.test.ts && npm run typecheck`
Expected: config tests PASS. Typecheck FAILS in `client.ts`, `poller.ts`, `index.ts`, `demo.ts` — those are Tasks 4-8 and are expected to be red until then.

- [ ] **Step 7: Commit**

```bash
git add src/types.ts src/config.ts config.example.json tests/config.test.ts
git commit -m "feat: take orgs, repos and local clone roots in config"
```

---

### Task 2: Local repo discovery

**Files:**
- Create: `src/git/discover-repos.ts`
- Test: `tests/discover-repos.test.ts`

**Interfaces:**
- Consumes: `Config` from Task 1.
- Produces:
  - `parseGitHubRemote(url: string): { owner: string; name: string } | null`
  - `defaultBranchOf(repoPath: string): string`
  - `repoFromPath(repoPath: string): { owner: string; name: string; repoPath: string; defaultBranch: string } | null`
  - `type RepoScope = { orgs: string[]; repos: string[] }` (exported)
  - `inScope(owner: string, name: string, scope: RepoScope): boolean` — true when `owner` matches an org or `owner/name` matches a repo, case-insensitively
  - `discoverLocalRepos(roots: string[], paths: string[], scope: RepoScope): Map<string, { repoPath: string; defaultBranch: string }>` keyed by `` `${owner}/${name}` ``

- [ ] **Step 1: Write the failing tests**

Mock `node:child_process` and `node:fs` with `vi.mock`. Cover:

```ts
describe('parseGitHubRemote', () => {
  it.each([
    ['git@github.com:paranext/paranext-core.git', 'paranext', 'paranext-core'],
    ['https://github.com/paranext/paranext-core.git', 'paranext', 'paranext-core'],
    ['https://github.com/paranext/paranext-core', 'paranext', 'paranext-core'],
    ['ssh://git@github.com/sillsdev/libpalaso.git', 'sillsdev', 'libpalaso'],
  ])('parses %s', (url, owner, name) => {
    expect(parseGitHubRemote(url)).toEqual({ owner, name });
  });
  it.each(['https://gitlab.com/a/b.git', 'git@bitbucket.org:a/b.git', 'not a url', ''])
    ('returns null for %s', (url) => { expect(parseGitHubRemote(url)).toBeNull(); });
});
```

For `inScope`: `('Paranext', 'x', { orgs: ['paranext'], repos: [] })` is true; `('sillsdev', 'fieldworks', { orgs: [], repos: ['SILLSDEV/FieldWorks'] })` is true; `('sillsdev', 'libpalaso', { orgs: [], repos: ['sillsdev/fieldworks'] })` is false.

For `discoverLocalRepos`: a root with two clones both in `orgs` yields both; a scanned clone owned outside `orgs` is dropped; with `{ orgs: [], repos: ['paranext/paranext-core'] }`, a root holding `paranext-core` and `paranext-extensions` yields only `paranext/paranext-core`; that same clone named in `paths` is kept; an explicit path and a root resolving to the same repo yields one entry with the explicit path winning; a subdirectory that is not a git repo is skipped; a root that does not exist is skipped without throwing. For `defaultBranchOf`: returns `master` when `symbolic-ref` prints `origin/master`, and falls back to `main` when the command throws.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/discover-repos.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/git/discover-repos.ts`**

`parseGitHubRemote` is pure string parsing — no network, no `URL` parsing of SSH forms, which `new URL()` does not accept. Strip a trailing `.git` and a trailing slash before splitting. `defaultBranchOf` runs `git -C <path> symbolic-ref --short refs/remotes/origin/HEAD`, trims, strips a leading `origin/`, and returns `'main'` on any throw or empty output. `repoFromPath` runs `git -C <path> remote get-url origin` inside try/catch, returning `null` on failure. `discoverLocalRepos` applies roots first (reading immediate subdirectories with `readdirSync(root, { withFileTypes: true })`, skipping non-directories, guarded by try/catch per root so a missing root is skipped), keeping only repos that pass `inScope`; then applies `paths`, which are kept unconditionally and overwrite any root-discovered entry of the same key.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/discover-repos.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/git/discover-repos.ts tests/discover-repos.test.ts
git commit -m "feat: discover local clones from roots and explicit paths"
```

---

### Task 3: Trunk branch is per-repo

**Files:**
- Modify: `src/git/branches.ts`
- Test: `tests/branches.test.ts`

**Interfaces:**
- Produces: `parseBranchLines(lines: string[], prBranchNames: Set<string>, defaultBranch: string): BranchInput[]` and `readBranches(repoPath: string, prBranchNames: Set<string>, defaultBranch: string): BranchInput[]`.

- [ ] **Step 1: Write the failing tests**

Update existing calls to pass `'main'`. Add:

```ts
it('hides the trunk of a repo that uses master', () => {
  const lines = ['master\t[behind 2]\trefs/remotes/origin/master', 'feature-x\t\t'];
  expect(parseBranchLines(lines, new Set(), 'master').map((b) => b.name)).toEqual(['feature-x']);
});
it('keeps a branch named main when the trunk is master', () => {
  const lines = ['main\t\t', 'master\t\t'];
  expect(parseBranchLines(lines, new Set(), 'master').map((b) => b.name)).toEqual(['main']);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/branches.test.ts`
Expected: FAIL — `master` is still listed and `main` still filtered.

- [ ] **Step 3: Add the `defaultBranch` parameter in `src/git/branches.ts`**

Replace the literal `parts[0] !== 'main'` filter with a comparison against `defaultBranch`, and thread the parameter through `readBranches`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/branches.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/git/branches.ts tests/branches.test.ts
git commit -m "fix: hide each repo's own trunk, not just main"
```

---

### Task 4: Multi-org search

**Files:**
- Modify: `src/github/client.ts` (the `searchScope` helper, ~line 84-99)
- Test: `tests/client.test.ts`

**Interfaces:**
- Consumes: `Config.orgs` and `Config.repos` from Task 1.
- Produces: `searchScope(cfg)` returning `org:a org:b repo:c/d` (org terms first, then repo terms; either list may be absent); `fetchOpenPrs` and `fetchReviewingPrs` signatures unchanged.

- [ ] **Step 1: Write the failing tests**

Replace the two `scope` tests with:

```ts
it('searches every configured org in one query', async () => {
  expect(await searchedQuery({ ...cfg, orgs: ['paranext', 'sillsdev'] }))
    .toBe('org:paranext org:sillsdev is:pr is:open author:jolierabideau sort:updated-desc');
});
it('searches a single repo when only repos is set', async () => {
  const { orgs: _drop, ...rest } = cfg;
  expect(await searchedQuery({ ...rest, repos: ['paranext/paranext-core'] }))
    .toBe('repo:paranext/paranext-core is:pr is:open author:jolierabideau sort:updated-desc');
});
it('mixes orgs and repos in one query', async () => {
  expect(await searchedQuery({ ...cfg, orgs: ['paranext'], repos: ['sillsdev/fieldworks'] }))
    .toBe('org:paranext repo:sillsdev/fieldworks is:pr is:open author:jolierabideau sort:updated-desc');
});
it('scopes the reviewing searches to every configured org', async () => {
  const queries = await reviewingQueries({ ...cfg, orgs: ['paranext', 'sillsdev'] });
  expect(queries.every((q) => q.startsWith('org:paranext org:sillsdev is:pr is:open -author:'))).toBe(true);
});
```

Update the shared `cfg` fixture in this file to the Task 1 shape.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/client.test.ts`
Expected: FAIL — the query still reads `repo:paranext/paranext-core`.

- [ ] **Step 3: Rewrite `searchScope` in `src/github/client.ts`**

Org terms for `cfg.orgs ?? []`, then repo terms for `cfg.repos ?? []`, space-joined. Export it — Task 5's `seedNames` reuses it. Nothing else in the file changes.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/github/client.ts tests/client.test.ts
git commit -m "feat: search every configured org and repo in one query"
```

---

### Task 5: Poller assembles branches from every clone

**Files:**
- Modify: `src/types.ts` (`BranchInput` gains `repo: string`)
- Modify: `src/server/poller.ts` (branch read ~line 201, `buildBoard` ~line 142, `seedNames` ~line 295)
- Test: `tests/poller.test.ts`

**Interfaces:**
- Consumes: `discoverLocalRepos` (Task 2), `readBranches(repoPath, prBranchNames, defaultBranch)` (Task 3), `searchScope` (Task 4).
- Produces: board `branches` items carrying `repo`; `seedNames(cfg)` keyed by `searchScope(cfg)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('stamps each branch with the repo it came from', () => { /* two mocked clones, assert repo on each branch */ });
it('keeps same-named branches from two different repos', () => {
  // both clones expose a branch 'fix-typo'; expect two board branches with distinct repos
});
it('names seeded lists after the org scope so a widened config reseeds', () => {
  expect(seedNames({ ...cfg, orgs: ['paranext'] }).own)
    .not.toBe(seedNames({ ...cfg, orgs: ['paranext', 'sillsdev'] }).own);
});
it('reseeds when switching from one repo to many', () => {
  const { orgs: _drop, ...rest } = cfg;
  expect(seedNames({ ...rest, repos: ['paranext/paranext-core'] }).own)
    .not.toBe(seedNames({ ...cfg, orgs: ['paranext'] }).own);
});
```

Mock `../src/git/discover-repos.js` and `../src/git/branches.js`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/poller.test.ts`
Expected: FAIL — branches carry no `repo` and `seedNames` reads `cfg.scope`.

- [ ] **Step 3: Add `repo` to `BranchInput` and thread it through the poller**

In `refresh()`, replace the single `readBranches(cfg.repoPath, …)` call with a loop over `discoverLocalRepos(cfg.localRepoRoots ?? [], cfg.localRepoPaths ?? [], { orgs: cfg.orgs ?? [], repos: cfg.repos ?? [] })`, calling `readBranches(repoPath, new Set(), defaultBranch)` per entry and stamping each result with that entry's key. Pass `repo` through in `buildBoard`'s `branches.map`. Rewrite `seedNames` to build its names from `searchScope(cfg)`.

- [ ] **Step 4: Write the failing truncation test**

The spec requires the board to say so rather than silently dropping PRs when a
search hits GitHub's 50-result cap.

```ts
it('says so when a search comes back at the 50-result cap', () => {
  const prs = Array.from({ length: 50 }, (_, i) => makePr({ number: i + 1 }));
  expect(buildBoard(prs, [], store, cfg, new Date()).error).toMatch(/50 most recently updated/);
});
it('says nothing when a search is under the cap', () => {
  expect(buildBoard([makePr({ number: 1 })], [], store, cfg, new Date()).error).toBeUndefined();
});
```

- [ ] **Step 5: Surface truncation in `buildBoard`**

A search that returns exactly 50 nodes was probably capped. In `buildBoard`,
when `prs.length === 50` set `board.error` to a note naming the affected tab and
saying only the 50 most recently updated are shown. Keep the existing
Others'-PRs error precedence: a failed reviewing search still wins, since a
stale list is the more serious condition.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run tests/poller.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/types.ts src/server/poller.ts tests/poller.test.ts
git commit -m "feat: build the branch list from every discovered clone"
```

---

### Task 6: Server startup

**Files:**
- Modify: `src/server/index.ts:8-16`
- Modify: `src/store/db.ts` (`openStore` signature ~line 41, `migrateLegacyTables` ~line 121)
- Test: `tests/store.test.ts`

**Interfaces:**
- Produces: `openStore(path: string, homeRepo?: string): Store`.

- [ ] **Step 1: Write the failing test**

```ts
it('skips the legacy migration when no homeRepo is configured', () => {
  // seed a legacy `discord` table on a temp db, open without homeRepo,
  // expect no throw and the legacy table left untouched
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL — `homeRepo` is required.

- [ ] **Step 3: Make `homeRepo` optional**

In `src/store/db.ts`, widen the parameter to `homeRepo?: string` and guard the `migrateLegacyTables` call on it. In `src/server/index.ts`, pass `config.homeRepo`, and replace the startup log with everything searched and the discovered clone count, e.g. `Tracking ${config.me} across paranext, sillsdev/fieldworks (14 local clones)` — orgs then repos, comma-joined.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: store tests PASS. Typecheck still FAILS in `demo.ts` and the client until Tasks 7-8.

- [ ] **Step 5: Commit**

```bash
git add src/server/index.ts src/store/db.ts tests/store.test.ts
git commit -m "feat: make the legacy stamp migration optional"
```

---

### Task 7: Group the branch list by repo

**Files:**
- Modify: `client/src/api.ts:29`
- Modify: `client/src/App.tsx:214-230`

**Interfaces:**
- Consumes: board `branches` items carrying `repo` (Task 5).

- [ ] **Step 1: Add `repo` to the branch type in `client/src/api.ts`**

`branches: { name: string; bucket: string; repo: string }[]`.

- [ ] **Step 2: Group by repo in `client/src/App.tsx`**

Inside the existing `<details>`, group `board.branches` by `repo`, rendering one subheading per repo above that repo's `<ul>`. **The list key becomes `` `${b.repo}/${b.name}` ``** — branch names collide across repos and React keys must be unique. Keep the existing explanatory comment and the `dead-branch` suffix. Follow the existing unstyled-className convention.

- [ ] **Step 3: Verify**

Run: `npm run typecheck`
Expected: PASS for the client; `demo.ts` may still be red until Task 8.

- [ ] **Step 4: Commit**

```bash
git add client/src/api.ts client/src/App.tsx
git commit -m "feat: group the local branch list by repo"
```

---

### Task 8: Demo mode

**Files:**
- Modify: `src/server/demo.ts` (`DEMO_CONFIG`, the fixture load ~line 59, demo branch fixtures)
- Test: `tests/demo.test.ts`

**Interfaces:**
- Consumes: `Config` (Task 1), branch `repo` (Task 5).

- [ ] **Step 1: Write the failing test**

```ts
it('serves a board spanning more than one org', async () => {
  const owners = new Set(board.items.map((i) => i.repo.split('/')[0]));
  expect(owners.size).toBeGreaterThan(1);
});
it('groups demo branches under more than one repo', () => { /* assert distinct branch repos */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/demo.test.ts`
Expected: FAIL — every fixture resolves to `paranext/paranext-core`.

- [ ] **Step 3: Update `src/server/demo.ts`**

`DEMO_CONFIG` takes the Task 1 shape, with `orgs` naming the two demo orgs and `localRepoRoots`/`localRepoPaths` omitted so demo mode never touches disk. Add a demo-only override map from two fixture PR numbers to a second org's `owner/name`, applied at the existing `fixture.repo ?? repoFromUrl(fixture.url)` seam. **Do not edit the fixture files** — rewriting their URLs would make demo cards link to PRs that do not exist. Give the demo branch fixtures a `repo` each, spread across two repos.

- [ ] **Step 4: Run the full suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: both PASS. This is the first point at which the whole tree is green.

- [ ] **Step 5: Commit**

```bash
git add src/server/demo.ts tests/demo.test.ts
git commit -m "feat: show a multi-org board in demo mode"
```

---

### Task 9: README and docs

**Files:**
- Modify: `README.md` (config table ~lines 184-205, and ~line 286)

- [ ] **Step 1: Rewrite the config documentation**

Replace the `repoPath`/`owner`/`name`/`scope` rows with `orgs`, `repos`, `localRepoRoots`, `localRepoPaths`, `homeRepo`. Add a short "Single repo or many" section with two config snippets: one repo only (`"repos": ["paranext/paranext-core"]`, no `orgs`, one `localRepoPaths` entry), and several orgs (`orgs` plus a `localRepoRoots` entry); note the two can be mixed and that leaving out both clone keys turns the branch list off. State that scanned roots are filtered to `orgs` and `repos` while `localRepoPaths` entries are always kept, and that an upgraded config must drop the old keys or startup will fail with an upgrade message.

- [ ] **Step 2: Verify**

Run: `grep -nE 'repoPath|"scope"|\bowner\b' README.md`
Expected: no stale config references outside historical notes.

- [ ] **Step 3: Commit**

```bash
git add README.md docs/superpowers/specs docs/superpowers/plans
git commit -m "docs: document single-repo and multi-org configuration"
```
