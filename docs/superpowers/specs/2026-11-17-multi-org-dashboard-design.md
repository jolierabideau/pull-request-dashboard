# Multi-org PR dashboard — finishing issue #4

## Intent and why

The dashboard is used by someone who contributes to a dozen-plus repos across
three GitHub organizations. Today it tracks one owner at a time, so covering
three orgs means running three instances — three ports, three databases, three
browser tabs, and no single answer to "is anything waiting on me?".

Issue #4 asked for one board across all of it. PR #5 (merged 2026-10-30)
delivered the invasive half: a PR is now identified by `prKey(repo, number)`
rather than a bare number, the store is keyed by that string, the Discord route
is `POST /api/pr/:owner/:name/:number/discord`, and cards carry a repo label.
What #5 did *not* do is widen the configuration: `config.json` still requires a
single `owner`/`name`/`repoPath`, the search covers one owner via
`"scope": "org"`, and the local-branch list reads exactly one clone.

This design finishes the job. Nothing downstream of PR identity has to change,
which is why the remaining work is small and well-contained.

## Goals

- One board covering every repo in a configured set of organizations.
- The local-branch cleanup list covers every clone on disk that the user owns,
  not just one, and keeps working as repos are added.
- Adding a fourth org, or a thirteenth repo, is a config edit at most — never a
  code change, and for a new repo under an existing root, not even that.
- Existing Discord "posted" stamps survive the upgrade.
- Multi-org is opt-in by what you list, not a mode switch. Someone who wants
  the old single-repo board lists just that repo in `repos` and gets exactly
  that; someone who wants everything lists `orgs`; both can be mixed. (Added
  2026-12-10 at the user's request.)

## Non-goals

- No change to bucket rules, notification rules, or the Others' PRs tab logic.
  `src/rules/*.ts` and `src/claude/escalate.ts` are untouched: they read only
  user-level settings (`me`, `botLogins`, `staleAfterHours`, `quietAfterDays`)
  which stay global, and escalation is keyed by GitHub's globally-unique review
  node ID.
- No styling work. The project has no stylesheet; new elements follow the
  existing unstyled-className convention.
- No correlation of local branches to PRs. The GraphQL query does not fetch
  `headRefName`, so the branch list stays "a plain list of local branches" as
  the current code comment says.

## Anti-goals

Things that would make this a failure even if it shipped:

- **A noisy reviewer tab.** The Others' PRs tab searches `reviewed-by:me` and
  `commenter:me`. If discovery went fully global (the original plan's
  `is:pr is:open author:${me}` with no qualifier), that tab would fill with every
  stranger's repo the user ever drive-by commented on. Scoping to the configured
  orgs is what keeps it meaningful.
- **A notification burst on upgrade.** Widening the search surfaces many PRs at
  once. If each fired a notification, the user would mute the dashboard and
  never come back.
- **Unrelated repos leaking into the branch list.** A scanned root will contain
  clones of other people's repos and non-git folders. Anything not resolvable to
  a GitHub `origin` must be silently skipped, not guessed at.

## Constraints

- GitHub search returns at most 50 PRs per search; the code already sorts
  `updated-desc` to make the cap bite on the least relevant items first.
  Measured against the live API for this user across `paranext` + `sillsdev`:
  6 authored, 17 `reviewed-by`, 18 `commenter`. There is ample headroom, so no
  paging is designed here — but see the board marker under Search.
- GitHub ORs repeated `org:` qualifiers in one query. Verified empirically
  against the live API: `org:paranext` → 182 open PRs, `org:sillsdev` → 427,
  `org:paranext org:sillsdev` → 609. So all orgs cost **one** search, not one
  per org, for each of the three existing searches.
- `repo:` qualifiers OR the same way, and with `org:` too. Verified 2026-12-10:
  `org:paranext` → 174, `repo:sillsdev/fieldworks` → 20, both together → 194;
  `repo:paranext/paranext-core` → 88, plus `repo:sillsdev/fieldworks` → 108.
  Mixing `orgs` and `repos` is therefore still one search.
- The SQLite file is a gitignored local cache of derived state, except for the
  Discord stamps, which are the one piece of genuinely user-entered state in it.
- Windows is a supported platform (config paths in the example file use
  `c:/projects`-style paths), so path handling must not assume POSIX.
- **Trunk branches are not uniformly named.** Surveyed across `paranext` +
  `sillsdev` (145 repos): 81 `main`, 51 `master`, 11 `develop`, 1 other. Today
  `parseBranchLines` hardcodes `parts[0] !== 'main'`, which is correct for one
  repo and wrong for most of them at this scale.
- The user does not work through forks: of their 6 open PRs, 0 are
  cross-repository. Fork handling is therefore a documented limit, not a
  designed feature (see Known limits).

## Approaches

Two decisions were put to the user in conversation; both are recorded here with
what they traded off.

### Discovery scope: a list of orgs (chosen) vs. fully global

The original plan attached to issue #4 called for dropping the repo qualifier
entirely, searching `is:pr is:open author:${me}` and letting GitHub return
everything the token can see. That plan predates PR #5's Others' PRs tab, which
reuses the same scope helper.

- **Fully global** — least configuration, finds PRs in repos the user forgot
  about. But it widens the reviewer tab to all of GitHub, which directly hits
  the "noisy reviewer tab" anti-goal.
- **List of orgs (chosen)** — `orgs: ["paranext", "sillsdev", ...]` builds
  `org:a org:b org:c`. Still no per-repo maintenance, still one search, and the
  reviewer tab stays scoped to work that matters. Costs one config line per org,
  which changes about once a year.

### Turning multi-org off: list repos (chosen) vs. a mode switch

The user wants people to be able to turn multi-org on and off in config.

- **`repos` alongside `orgs` (chosen)** — config accepts `orgs`, `repos`
  (`"owner/name"` strings), or both; at least one entry overall. "Off" is
  listing a single repo. One config shape, one search path, one validation
  story; the scope builder just emits `repo:` terms next to `org:` terms.
- **A `multiOrg: false` switch that keeps the old keys working** — easy to
  explain, but two config shapes and two code paths through search, poller and
  branch list, and it gives up the legacy-key hard-fail that protects Discord
  stamps on upgrade.
- **Only toggling local-branch scanning** — already true (both clone keys are
  optional) and documented, but not what was asked.

### Local clone discovery: roots + explicit paths (chosen)

- **Roots + explicit paths (chosen)** — `localRepoRoots` scans each root's
  immediate subdirectories; `localRepoPaths` names clones living elsewhere. A
  new clone under an existing root is found with no config edit. Costs a new
  module with real parsing surface and a `git remote get-url` per candidate
  directory per poll.
- **Explicit paths only** — far less code and nothing unexpected ever appears,
  but the user maintains a dozen-plus paths by hand and every new clone needs a
  config edit. That is the per-repo maintenance issue #4 exists to remove.
- **Match PR repos to folders by name** — no clone config at all: for each repo
  the PR search returned, look for `<root>/<name>`. Rejected: it only ever finds
  repos with an open PR *right now*, which defeats the cleanup reminder, whose
  entire purpose is catching a branch left behind *after* its PR merged.

## The design

### Config shape

`Config` in `src/types.ts`:

```ts
export interface Config {
  me: string;
  botLogins: string[];
  pollIntervalMs: number;
  staleAfterHours: number;
  quietAfterDays?: number;
  /** Orgs whose repos are all searched. */
  orgs?: string[];
  /**
   * Individual repos to search, as `owner/name`. With `orgs` omitted this is
   * the single-repo (multi-org off) setup. `orgs` and `repos` together must
   * name at least one entry.
   */
  repos?: string[];
  /** Each root's immediate subdirectories are scanned for git clones. */
  localRepoRoots?: string[];
  /** Individual clone paths, for repos outside any root above. */
  localRepoPaths?: string[];
  /**
   * `owner/name` of the repo this dashboard tracked before multi-org support.
   * Used only to carry pre-#5 Discord stamps forward; may be dropped once
   * upgraded.
   */
  homeRepo?: string;
}
```

`owner`, `name`, `repoPath` and `scope` are removed.

`src/config.ts`: `REQUIRED` becomes
`['me', 'botLogins', 'pollIntervalMs', 'staleAfterHours']`. The `scope`
validation is deleted. New validation:

- `orgs` and `repos`, each if present, must be an array of non-empty strings,
  and together they must hold at least one entry — otherwise throw naming
  both keys.
- Every `repos` entry must look like `owner/name`.
- Every entry of `localRepoRoots` and `localRepoPaths` that is present must
  exist on disk, replacing today's single `existsSync(repoPath)` check. Both
  keys are optional and independent — either, both, or neither. With neither,
  the branch list is simply empty.
- `homeRepo`, if present, must look like `owner/name`.
- **Legacy keys hard-fail.** If `owner`, `name`, `repoPath` or `scope` is
  present, `loadConfig` throws with an upgrade message naming `orgs`, `repos`
  and `localRepoRoots` — and spelling out that the old single-repo setup is now
  `"repos": ["<owner>/<name>"]` plus `"localRepoPaths": ["<repoPath>"]`, filled
  in from the values it found. `loadConfig` otherwise ignores unknown keys, so without this
  an upgraded user gets a clean startup, a silently empty branch list, and — if
  they never hand-wrote `homeRepo` — silently lost Discord stamps. Failing loudly
  at startup is the only point where that is still fixable.

**My call on `homeRepo`:** this checkout's database already holds only the
`_v2` tables, meaning `migrateLegacyTables` has already run and dropped the
legacy ones, so the carry-forward cannot fire here. It is kept anyway — three
lines guarding a stated goal for any other machine whose database predates
PR #5. The hard-fail above is what actually protects the stamps in practice.

`config.example.json` is updated to match, with `orgs`, an empty `repos`, and
a placeholder root. The README gets a short "single repo or many" section
showing both setups.

### Local repo discovery (new: `src/git/discover-repos.ts`)

- `parseGitHubRemote(url): { owner, name } | null` — a pure function handling
  `git@github.com:owner/name.git`, `https://github.com/owner/name(.git)?`, and
  `ssh://git@github.com/owner/name.git`. Returns `null` for a non-GitHub host or
  anything unparseable. This is the piece that earns real test coverage.
- `repoFromPath(path): { owner, name, repoPath } | null` — runs
  `git -C <path> remote get-url origin`, parses the result. Returns `null` on any
  failure (not a repo, no `origin`, non-GitHub origin). **Never throws**, matching
  `readBranches`'s existing swallow-and-degrade posture.
- `defaultBranchOf(path): string` — `git -C <path> symbolic-ref --short
  refs/remotes/origin/HEAD`, stripped of its `origin/` prefix, falling back to
  `'main'` when the ref is absent (a clone that never fetched, or a bare init).
  Local only; no network call.
- `discoverLocalRepos(roots, paths): Map<string, { repoPath, defaultBranch }>`
  keyed by `"owner/name"`. For each root, list immediate subdirectories and
  run `repoFromPath`; for each explicit path, run it directly. On a duplicate
  `owner/name`, the later entry wins (last writer in iteration order) — explicit
  paths are applied after roots so an explicit path overrides a scanned one.

**Scanned roots are filtered to `cfg.orgs`; explicit paths are not.** A root
such as `c:/projects` holds clones the dashboard has no business reporting on —
other people's repos, tutorial checkouts, vendored dependencies — and every one
of them resolves to a perfectly valid GitHub origin. So a repo discovered by
scanning a root is kept only when its owner is in `cfg.orgs` or its
`owner/name` is in `cfg.repos` (matched case-insensitively, as GitHub
logins are). An entry in
`localRepoPaths` was named deliberately by the user and is always kept, whatever
its owner. This is the user's decision, taken in conversation.

Consequence to be aware of: a clone sitting under a scanned root whose owner is
not in `orgs` will not appear, and nothing will say why. The fix is to add its
owner to `orgs`, or to name the clone in `localRepoPaths`. The startup log line
reports how many clones were discovered, which is the signal that something is
missing.

Discovery is deliberately **not** filtered against the PR search results: a
clone with no open PR is exactly the case the cleanup reminder is for.

### Trunk branches (`src/git/branches.ts`)

This module was originally scoped as untouched. The default-branch survey above
shows that is not tenable: a hardcoded `main` filter leaves a permanent, never-
ageing entry in the branch list for every `master`/`develop` repo, which is
noise in precisely the feature being added.

`parseBranchLines(lines, prBranchNames)` gains a third parameter,
`defaultBranch: string`, and filters against it instead of the literal
`'main'`. `readBranches(repoPath, prBranchNames, defaultBranch)` passes it
through. The poller supplies each repo's value from `discoverLocalRepos`.

### Search (`src/github/client.ts`)

`searchScope(cfg)` becomes the `org:` terms for `cfg.orgs` followed by the
`repo:` terms for `cfg.repos`, space-joined. Both
`fetchOpenPrs` and `fetchReviewingPrs` keep their current shape and inherit the
widening. No new searches, no fan-out.

**Builder's call (truncation honesty):** when a search returns exactly 50 nodes
the result is possibly truncated, and the board should say so rather than
silently dropping PRs — a short note on the affected tab, reusing the existing
`board.error` channel. Current volumes are far below the cap, so this is a
tripwire for later growth, not a feature.

### Poller (`src/server/poller.ts`)

- `BranchInput` and the board's `BranchItem` gain `repo: string`.
- `refresh()` calls `discoverLocalRepos(cfg.localRepoRoots ?? [], cfg.localRepoPaths ?? [])`
  and, for every discovered repo, calls the existing `readBranches(repoPath, …)`
  unchanged, stamping each returned branch with that repo's `owner/name`.
  `buildBoard` passes `repo` through alongside the existing branch fields.
- `seedNames(cfg)` currently names lists after what they search, so that
  switching scope reseeds and suppresses a burst. It keeps that property by
  naming them after the full scope string (org and repo terms) — upgrading from single-repo config
  produces new list names, and so does switching between one repo and many,
  so the first poll after either change seeds silently
  instead of announcing every newly visible PR. **This is what satisfies the
  "no notification burst" anti-goal, and it falls out of existing behaviour.**

### Server startup (`src/server/index.ts`)

- `openStore(path, homeRepo)` takes `cfg.homeRepo` when set. When it is absent,
  the legacy carry-forward is skipped — correct, because a config with no
  `homeRepo` either never ran the old single-repo build or has already upgraded.
  **Builder's call:** `openStore`'s second parameter becomes
  `string | undefined`, and its migration block is guarded on it rather than the
  signature being split in two.
- The startup log line names the orgs and the number of discovered clones, e.g.
  `Tracking <me> across paranext, sillsdev (14 local clones)`.

### Client (`client/`)

- `client/src/api.ts`: the branch type gains `repo: string`.
- `client/src/App.tsx`: the local-branches `<details>` groups by repo, one
  subheading per repo, instead of one flat list. **The list key must change from
  `b.name` to `` `${b.repo}/${b.name}` ``** — branch names such as `main` or a
  shared feature name collide across repos, and React keys must be unique.
- `client/src/Card.tsx` needs no change; it already renders the repo label.

### Demo mode and fixtures

- `src/server/demo.ts`: `DEMO_CONFIG` takes the new shape, with `orgs` set to
  the fixture orgs and `localRepoRoots`/`localRepoPaths` omitted so demo mode
  never touches disk. Demo branch fixtures gain `repo`, spread across at least
  two repos so the grouping is visible.
- **Correction to an earlier draft of this document:** the fixtures do *not*
  carry a `repo` field. All nine are `paranext/paranext-core` URLs, and
  `demo.ts` computes `fixture.repo ?? repoFromUrl(fixture.url)` at load time.
- **Builder's call:** do not edit the fixture files. Rewriting their `url` would
  make demo cards link to PRs that do not exist, and adding a `repo` field that
  contradicts the URL plants an inconsistency the fixture tests may assert
  against. Instead, `demo.ts` applies a small demo-only repo override map
  (two fixture numbers → a second org's `owner/name`) at assembly time, where
  the existing `fixture.repo ?? …` fallback already provides the seam. Fixtures
  stay faithful captures; demo mode still shows real multi-org grouping.

## Testing

- **New** `tests/discover-repos.test.ts`: `parseGitHubRemote` across SSH, HTTPS
  with and without `.git`, `ssh://`, a non-GitHub host, and garbage;
  `discoverLocalRepos` with `fs`/`child_process` mocked, covering multiple
  roots, an explicit path outside every root, a root and an explicit path
  resolving to the same repo, a subdirectory that is not a git repo, and a repo
  whose `origin` points somewhere other than GitHub. Plus the org filter: a
  scanned clone owned by an org outside `cfg.orgs` is dropped, while the same
  clone named in `localRepoPaths` is kept.
- Single-repo setup: config with only `repos: ["paranext/paranext-core"]` loads,
  produces `repo:paranext/paranext-core` as the scope, and a scanned root keeps
  that clone and drops a sibling clone from the same org.
- Mixed setup: `orgs` + `repos` produce one scope string with both kinds of
  term; config with both empty or both absent is rejected.
- `defaultBranchOf` and the `parseBranchLines` trunk filter: a repo on `master`
  does not show its trunk in the branch list, and neither does one on `main`.
- **Updated**: `tests/config.test.ts` (`orgs`/`repos` at-least-one rule, `owner/name`
  shape, removed keys, root existence checks), `tests/client.test.ts` (multi-org scope string),
  `tests/poller.test.ts` (branches stamped per repo; branch list assembled from
  several clones), `tests/demo.test.ts`, `tests/fixtures.test.ts`,
  `tests/classify-fixtures.test.ts`.
- A regression test that two clones contributing a branch of the same name both
  survive into the board — this is the React-key collision in test form.

## Known limits

- **Forks.** `repoFromPath` reads `origin`, so a clone of a personal fork keys
  as `me/<name>` and its branch-list heading will not match any card on the
  board. Measured as a non-issue for this user (0 of 6 open PRs are
  cross-repository) and left unhandled rather than guessed at. If it ever
  bites, the fix is to consult the `upstream` remote when `origin` resolves to
  the user's own login.
- **Search truncation** at 50 per search, with the tripwire described above.

## What is left to the builder

- Whether `discoverLocalRepos` runs on every poll or is cached with invalidation.
  Start with every poll; it is a cheap subprocess per directory at a 3-minute
  interval, and caching can come if it ever shows up as slow.
- Exact subheading markup for the grouped branch list, following the existing
  unstyled-className convention.
- Whether `repoFromPath` shells out via `execFileSync` (matching `branches.ts`)
  or reads `.git/config` directly. `execFileSync` matches the existing code and
  handles worktrees and `includeIf` correctly; prefer it absent a reason.
- Error-message wording throughout.
