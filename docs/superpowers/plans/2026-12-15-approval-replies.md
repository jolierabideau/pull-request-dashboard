# Keep an approval through acknowledging replies — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After the user approves someone else's PR, author replies keep it in **You approved** (marked unread) unless one of five real-request signals fires; a **Seen, still approved** button overrules the rules up to a point in time.

**Architecture:** The GitHub query gains markdown bodies, thread start times and review-request events. A pure scanning module finds questions and mentions outside quotes and code. `classifyReviewing` gets an approval branch that runs before the Reviewable footer rule, computes a baseline, and returns `review-needs-you` (request) or `review-approved` (unread / clear). A `review_seen` table and a POST route feed a `seenAt` into the classifier; the client shows a marker, a button, and an unread count on the collapsed bucket.

**Tech Stack:** TypeScript, Node ≥22, Fastify 5, better-sqlite3, React 19, Vitest. Run `npm test` and `npm run typecheck` (typecheck covers `src`, `tests`, `scripts`).

**Spec:** `docs/superpowers/specs/2026-12-15-approval-replies-design.md` — read it before starting any task.

## Global Constraints

- Receipts, verbatim (`<author>`, `<actor>`, `<who>` are logins):
  - `<actor> asked for your review again`
  - `<author> asked a question after your approval`
  - `<author> opened a review thread`
  - `<who> mentioned you`
  - `Reviewable is waiting on you`
  - `<author> replied after your approval`
  - `you approved; nothing new from <author> since` (unchanged)
  - `you marked it seen; still approved`
- Only activity **strictly after** the baseline counts. Pushes never count after an approval.
- Review requests count only when the actor is not the user, not in `botLogins`, and not missing.
- Resolved threads are ignored by signals 2–4.
- A mention or `?` inside a `>` quote, fenced code (```` ``` ```` or `~~~`), inline code, a URL, a markdown link target, or an HTML comment does not count.
- Button label: `Seen, still approved`. Unread marker text: `New reply`. Collapsed heading: `You approved (4 · 1 new reply)` (plural: `2 new replies`).
- Headline, tab-title count and notification keys are unchanged.
- Do not recapture the existing nine fixtures; only add `pr-3105.json`.

## Review Focus

- **CRLF bodies** (#3105's reply uses `\r\n`): a quote line ending in `\r` must still be recognised as quoted — test in Task 2.
- **Unclosed code fence**: everything after an opening fence with no close is code, so a `?` there does not count — test in Task 2.
- **`@` that is not a mention**: an email address (`x@jolierabideau.org`) or a longer login (`@jolierabideau-bot`) is not a mention — test in Task 2.
- **Activity at exactly the baseline / Seen time** is not "after" — test in Task 3.
- **A second approval after a Seen** moves the baseline to the new approval, so a request made between the Seen and the new approval does not resurface — test in Task 3.

---

### Task 1: Fetch bodies, thread start times and review requests

**Files:**
- Modify: `src/types.ts`, `src/github/query.ts`, `src/github/client.ts`
- Modify (add the new required fields to literals): `tests/reviewing.test.ts`, `tests/activity.test.ts`, `tests/poller.test.ts`, `tests/classify.test.ts`, and any other file `npm run typecheck` flags
- Create: `tests/fixtures/pr-3105.json` (via the capture script)
- Test: `tests/client.test.ts`, `tests/fixtures.test.ts`

**Interfaces:**
- Produces (in `src/types.ts`):
  - `CommentInput { author: string; createdAt: string; body: string }`
  - `ReviewInput` gains `body: string` (markdown; `bodyText` stays for the footer parser)
  - `ThreadInput` gains `startedAt: string | null` (opener's `createdAt`) and `lastCommentBody: string`
  - `export interface ReviewRequestInput { at: string; actor: string | null; reviewer: string }`
  - `PrInput` gains `reviewRequests: ReviewRequestInput[]`

- [ ] **Step 1: Write failing mapping tests** in `tests/client.test.ts`, new `describe('mapPullRequest — bodies and review requests')`:
  - a comment node `{ createdAt, body: 'hi?', author: { login: 'a' } }` maps to `{ author: 'a', createdAt, body: 'hi?' }`; a missing `body` maps to `''`.
  - a review node's `body` maps to `ReviewInput.body`.
  - a thread whose opener node has `createdAt: 'T1'` and last comment `body: 'B'` maps `startedAt: 'T1'`, `lastCommentBody: 'B'`; missing opener → `startedAt: null`.
  - `timelineItems.nodes` of `[{ createdAt: 'T', actor: { login: 'alice' }, requestedReviewer: { login: 'me' } }, { createdAt: 'T', actor: null, requestedReviewer: { login: 'me' } }, { createdAt: 'T', actor: { login: 'alice' }, requestedReviewer: {} }]` maps to `[{ at: 'T', actor: 'alice', reviewer: 'me' }, { at: 'T', actor: null, reviewer: 'me' }]` (team request dropped); missing `timelineItems` → `[]`.

- [ ] **Step 2: Run** `npx vitest run tests/client.test.ts` — Expected: the new tests FAIL.

- [ ] **Step 3: Extend `PR_FIELDS` in `src/github/query.ts`**: `body` on reviews and comments; `opener: comments(first: 1) { nodes { createdAt author { login } } }`; `comments(last: 1) { nodes { createdAt body author { login } } }`; and
  ```graphql
  timelineItems(last: 30, itemTypes: [REVIEW_REQUESTED_EVENT]) {
    nodes { ... on ReviewRequestedEvent { createdAt actor { login } requestedReviewer { ... on User { login } } } }
  }
  ```

- [ ] **Step 4: Map the new fields in `mapPullRequest`** (`src/github/client.ts`) and update the types. Then add the new fields to every hand-built `PrInput`/`CommentInput`/`ReviewInput`/`ThreadInput` in tests (`body: ''`, `startedAt: null`, `lastCommentBody: ''`, `reviewRequests: []`), including the `review`, `thread` and `pr` helpers in `tests/reviewing.test.ts`.

- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: all PASS, no type errors.

- [ ] **Step 6: Capture #3105** with `npx tsx scripts/capture-fixtures.ts 3105` (needs an authenticated `gh`). Add to `tests/fixtures.test.ts`: `pr-3105` is present, its author is `imnasnainaec`, it has an `APPROVED` review by `jolierabideau`, and an author comment whose `body` contains `\r\n> ` (pins the CRLF quoted reply). #3105 is someone else's PR: do not add it to `EXPECTED`, the demo's `FIXTURES`, or the own-PR loops in `tests/classify-fixtures.test.ts`.

- [ ] **Step 7: Run** `npx vitest run tests/fixtures.test.ts` — Expected: PASS.

- [ ] **Step 8: Commit**
  ```bash
  git add -A src tests scripts
  git commit -m "Fetch comment bodies, thread start times and review requests"
  ```

---

### Task 2: Scan markdown for questions and mentions

**Files:**
- Create: `src/rules/markdown-scan.ts`
- Test: `tests/markdown-scan.test.ts`

**Interfaces:**
- Produces:
  - `export function scannableText(markdown: string): string` — the body with quoted lines, fenced code, inline code, URLs, link targets and HTML comments removed.
  - `export function hasQuestion(markdown: string): boolean`
  - `export function mentions(markdown: string, login: string): boolean` — case-insensitive match of `(?<![\w@.-])@<login>(?![A-Za-z0-9-])` in `scannableText(markdown)`, with the login regex-escaped.

- [ ] **Step 1: Write failing tests** in `tests/markdown-scan.test.ts`:
  - `hasQuestion('Can you look again?')` → true; `hasQuestion('Done.')` → false.
  - `hasQuestion('> Can you confirm?\r\n\r\nConfirmed.')` → false (CRLF quote).
  - `hasQuestion('  > nested?\n> > deeper?\nok')` → false.
  - `hasQuestion('```\nwhy?\n```\nok')` → false; `hasQuestion('~~~\nwhy?\n~~~')` → false.
  - `hasQuestion('```\nunclosed why?\nstill code?')` → false.
  - `hasQuestion('use `a?.b` here')` → false.
  - `hasQuestion('see https://x.test/p?q=1')` → false; `hasQuestion('[raw](https://x.test/a?b=c)')` → false.
  - `hasQuestion('<!-- why? -->ok')` → false.
  - `hasQuestion('> quoted?\n\nWhat about this?')` → true.
  - The full #3105 author comment body (load `tests/fixtures/pr-3105.json`, the author's comment) → false.
  - `mentions('@jolierabideau thanks', 'jolierabideau')` → true; `mentions('@JolieRabideau', 'jolierabideau')` → true.
  - `mentions('> @jolierabideau said', 'jolierabideau')` → false; `` mentions('`@jolierabideau`', 'jolierabideau') `` → false.
  - `mentions('mail x@jolierabideau.org', 'jolierabideau')` → false; `mentions('@jolierabideau-bot', 'jolierabideau')` → false.
  - `mentions('cc @jolierabideau.', 'jolierabideau')` → true (trailing punctuation).

- [ ] **Step 2: Run** `npx vitest run tests/markdown-scan.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** in `src/rules/markdown-scan.ts`. Approach: split on `/\r?\n/`; walk lines tracking an open fence (a line whose trimmed start is ```` ``` ```` or `~~~` toggles; unclosed runs to the end); drop fence lines, fenced lines and lines matching `/^\s*>/`; join; then remove `<!--[\s\S]*?-->`, inline code `` /`[^`]*`/g ``, link targets `/\]\([^)]*\)/g`, and URLs `/https?:\/\/\S+/g`. `hasQuestion` = `scannableText(md).includes('?')`.

- [ ] **Step 4: Run** `npx vitest run tests/markdown-scan.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/rules/markdown-scan.ts tests/markdown-scan.test.ts
  git commit -m "Find questions and mentions outside quotes and code"
  ```

---

### Task 3: Approval branch in the reviewing classifier

**Files:**
- Modify: `src/types.ts` (Classification), `src/rules/reviewing.ts`, `src/rules/classify.ts` (its `done` sets `afterApproval: null`)
- Test: `tests/reviewing.test.ts`, `tests/classify-fixtures.test.ts`

**Interfaces:**
- Consumes: Task 1 types; `hasQuestion`, `mentions` from Task 2; existing `lastActivityOf`, `parseFooter`.
- Produces:
  - `Classification.afterApproval: 'unread' | 'request' | 'clear' | null`
  - `export interface ReviewLocalState { seenAt: string | null }` in `src/types.ts`
  - `classifyReviewing(pr: PrInput, cfg: Config, now: Date, local: ReviewLocalState = { seenAt: null }): Classification`

**Algorithm** (rules 1 quiet and 2 draft unchanged and first; then):

```
verdict = latestVerdictReview(pr, me)
if verdict?.state === 'APPROVED':
  baseline = max(verdict.submittedAt, mineToAuthor?.at, local.seenAt)   // nulls skipped
  requests = []                                                         // { at, receipt }, all that fire
  1. pr.reviewRequests: reviewer === me, actor not null/me/bot, at > baseline
  2. author comments (body), author non-PENDING reviews (body),
     unresolved threads startedBy me with lastCommentAuthor === author (lastCommentBody, at lastCommentAt)
     — any with at > baseline and hasQuestion(body); one receipt
  3. unresolved threads startedBy author with startedAt > baseline; one receipt
  4. comments, non-PENDING reviews, and unresolved threads' last comments by someone not author/me/bot,
     at > baseline and mentions(body, me); one receipt per distinct <who>
  5. non-PENDING, non-DISMISSED reviews with parseFooter(bodyText)?.waitingOn including me, submittedAt > baseline
  if requests: bucket review-needs-you, afterApproval 'request', receipts in signal order,
               displayTime = newest request at, ageEvent = that request's receipt
  reply = lastActivityOf(pr, author, { commits: false, threads: true, threadsWith: me })
  if reply && reply.at > baseline: review-approved, 'unread', `<author> replied after your approval`,
               displayTime reply.at, ageEvent `<author>'s reply`
  else: review-approved, 'clear'; receipt is `you marked it seen; still approved` when
        local.seenAt is the baseline, else today's `you approved; nothing new …`;
        displayTime/ageEvent as today ('you approved')
else: today's rule 3 (footer) then rule 5, unchanged, with afterApproval null
```

- [ ] **Step 1: Update existing tests** in `tests/reviewing.test.ts` to the new behaviour:
  - `'beats an approval'` (footer naming ALICE after approval) → rename `'does not pull an approval back when the footer names someone else'`, expect `review-approved`.
  - `'flips to needs-you when the author comments afterwards'` → `'marks an approval unread when the author comments afterwards'`: `review-approved`, `afterApproval: 'unread'`, receipt `alice replied after your approval`, `displayTime` `2026-09-08T00:00:00Z`.
  - `'flips to needs-you when the author replies in a review thread afterwards'`, `'… replies to a later comment review'`, `'… user's later reply was in another reviewer's thread'` → same unread expectations.
  - `'stays approved when nothing new came from the author'` also asserts `afterApproval: 'clear'`; `'ends the approval when the user later requests changes'` asserts `afterApproval: null`.

- [ ] **Step 2: Write new failing tests**, `describe('classifyReviewing — after an approval')`, approval at `2026-09-05`:
  - signal 1: request `{ at: '2026-09-07…', actor: ALICE, reviewer: me }` → `review-needs-you`, `afterApproval: 'request'`, receipt `alice asked for your review again`, `displayTime` = the request time. Negatives: actor `null`; actor `'devin-ai-integration'`; actor me; request at `2026-09-04` → all `review-approved`.
  - signal 2: author comment body `'Should I split this?'` → receipt `alice asked a question after your approval`. Same via an author review `body`, and via an unresolved thread `startedBy: me` whose `lastCommentBody` has a question. Negatives: body `'> did you mean this?\n\nDone.'` → unread approved; the same question in a **resolved** thread → approved, not request.
  - signal 3: unresolved thread `startedBy: ALICE, startedAt: '2026-09-07…'` → receipt `alice opened a review thread`. Negatives: `startedAt` before the approval; resolved.
  - signal 4: comment by `'bob'` with body `'@jolierabideau can you re-check?'` → receipt `bob mentioned you` (and not the question receipt, which is author-only). Negatives: same mention by ALICE (→ unread, plus question receipt since it has `?` — use a body without `?` for this negative); by `'devin-ai-integration'`; mention inside `> `.
  - signal 5: review by ALICE with `bodyText: footer(cfg.me)` at `2026-09-07` → receipt `Reviewable is waiting on you`. Negative: `footer('bob')` → approved.
  - two signals at once (request + question) → both receipts, in signal order; `displayTime` is the newer one.
  - push only after approval → `review-approved`, `afterApproval: 'clear'`.
  - Seen: comment with a question at `2026-09-07`, `seenAt: '2026-09-08…'` → `review-approved`, `'clear'`, receipt `you marked it seen; still approved`. Comment at exactly `seenAt` → still `'clear'`. New comment at `2026-09-09` (no `?`) → `'unread'`.
  - Baseline at exactly the approval time: author comment with the same timestamp as the approval → `'clear'`.
  - Re-approval after Seen: Seen `2026-09-06`, second approval `2026-09-08`, request at `2026-09-07` → `'clear'` (older than the new baseline).
  - Draft and quiet still win over an approval with a request.

- [ ] **Step 3: Run** `npx vitest run tests/reviewing.test.ts` — Expected: new and updated tests FAIL.

- [ ] **Step 4: Implement** per the algorithm above. Add `afterApproval` to `Classification`, set `null` in `classify.ts`'s `done` and in `reviewing.ts`'s non-approval paths. Update the doc comment on `classifyReviewing` (review requests are now consulted after an approval).

- [ ] **Step 5: Add the #3105 acceptance test** to `tests/classify-fixtures.test.ts`: `classifyReviewing(load(3105), cfg, new Date('2026-12-15T12:00:00Z'))` → `bucket: 'review-approved'`, `afterApproval: 'unread'`, receipts contain `imnasnainaec replied after your approval`.

- [ ] **Step 6: Run** `npm test && npm run typecheck` — Expected: PASS.

- [ ] **Step 7: Commit**
  ```bash
  git add src tests
  git commit -m "Keep an approval through replies; bring it back only on a real request"
  ```

---

### Task 4: Store, poller and route for "Seen, still approved"

**Files:**
- Modify: `src/store/db.ts`, `src/server/poller.ts`, `src/server/routes.ts`
- Create: `tests/routes.test.ts`
- Test: `tests/store.test.ts`, `tests/poller.test.ts`

**Interfaces:**
- Consumes: `classifyReviewing(pr, cfg, now, { seenAt })` from Task 3.
- Produces:
  - `Store.getReviewSeenAt(pr: string): string | null`, `Store.setReviewSeenAt(pr: string, at: string): void` (table `review_seen (pr_key TEXT PRIMARY KEY, seen_at TEXT NOT NULL)`, upsert).
  - Server `BoardItem` gains `afterApproval` (comes through the spread of the classification).
  - `POST /api/pr/:owner/:name/:number/seen`, body `{ asOf: string }` → `{ ok: true }`; 400 `{ error: 'bad PR number' | 'bad repo' | 'bad asOf' }`.

- [ ] **Step 1: Write failing tests**
  - `tests/store.test.ts`, `describe('review seen times')`: null before set; round-trips; overwrites.
  - `tests/poller.test.ts`, in `buildBoard`: a reviewing PR (author `'alice'`, user approval, later author comment) is `review-approved` / `'unread'`; after `store.setReviewSeenAt(prKey(...), <time after the comment>)` the same build gives `'clear'`.
  - `tests/routes.test.ts`: build `Fastify()`, `registerRoutes(app, fakePoller, openStore(':memory:'))` where `fakePoller` has `snapshot: () => null` and `refresh: vi.fn(async () => {})`. Using `app.inject`:
    - valid POST with `asOf: '2026-12-15T10:00:00Z'` → 200, store holds that value under `prKey('paranext/paranext-core', 3105)`, `refresh` called once.
    - `asOf` missing, `'not a date'`, or one hour in the future → 400 `bad asOf`, nothing stored.
    - number `'0'` → 400 `bad PR number`; owner `'a b'` → 400 `bad repo`.

- [ ] **Step 2: Run** `npx vitest run tests/store.test.ts tests/poller.test.ts tests/routes.test.ts` — Expected: new tests FAIL.

- [ ] **Step 3: Implement** the table and methods in `openStore`; in `buildBoard`, pass `{ seenAt: store.getReviewSeenAt(prKey(pr.repo, pr.number)) }` to `classifyReviewing`; add the route next to the Discord one, validating like it and rejecting `asOf` when `Number.isNaN(Date.parse(asOf))` or it is later than `Date.now()`; then `await poller.refresh()`.

- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src tests
  git commit -m "Store when an approved PR was marked seen, and serve a route to set it"
  ```

---

### Task 5: Card marker, button and the approved bucket's heading

**Files:**
- Modify: `client/src/api.ts`, `client/src/Card.tsx`, `client/src/buckets.ts`, `client/src/App.tsx`
- Test: `tests/board-text.test.ts`

**Interfaces:**
- Consumes: board items with `afterApproval`; route from Task 4.
- Produces:
  - client `BoardItem.afterApproval: 'unread' | 'request' | 'clear' | null`
  - `markSeen(repo: string, number: number, asOf: string): Promise<void>` in `client/src/api.ts`
  - `bucketHeading(label: string, items: { afterApproval?: string | null }[]): string` in `client/src/buckets.ts`

- [ ] **Step 1: Write failing tests** in `tests/board-text.test.ts`, `describe('bucketHeading')`:
  - `bucketHeading('You approved', [{ afterApproval: 'clear' }, { afterApproval: 'clear' }])` → `'You approved (2)'`
  - with one `'unread'` of four → `'You approved (4 · 1 new reply)'`
  - with two `'unread'` → `'… · 2 new replies)'`
  - `'request'` items are not counted as new replies.

- [ ] **Step 2: Run** `npx vitest run tests/board-text.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** `bucketHeading` and use it for every bucket's `<h2>` in `BucketSections` (`client/src/App.tsx`). Pass the board's `fetchedAt` (already available as `asOf` epoch ms; send `new Date(asOf).toISOString()`) through to `Card`. In `Card.tsx`: when `afterApproval === 'unread'`, render a `New reply` marker in the card head (text, styled like an existing badge); when `'unread'` or `'request'`, render a `Seen, still approved` button that calls `markSeen` then `onChange()`.

- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add client tests
  git commit -m "Show unread approvals and a Seen, still approved button"
  ```

---

### Task 6: Demo board and README

**Files:**
- Modify: `src/server/demo.ts`, `README.md`
- Test: `tests/demo.test.ts`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write failing tests** in `tests/demo.test.ts`: `buildDemoBoard().reviewing` contains one item with `bucket: 'review-approved'`, `afterApproval: 'unread'` and one with `bucket: 'review-needs-you'`, `afterApproval: 'request'`; after POSTing to the demo's seen route (or calling `store.setReviewSeenAt` with `DEMO_NOW`) and rebuilding, neither is `'unread'`/`'request'`.

- [ ] **Step 2: Run** `npx vitest run tests/demo.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement**: in `demo.ts`, add two hand-built reviewing `PrInput`s (author `'alice'`, repo `paranext/paranext-core`, numbers `9001`/`9002`, times shortly before `DEMO_NOW`): one with an approval then an acknowledging author comment, one with an approval then an author comment asking a question. Pass them as `reviewingPrs` to `buildBoard`. Add a demo `POST …/seen` route that stores `DEMO_NOW` (pinned clock, like the Discord route) and rebuilds.

- [ ] **Step 4: Update README** "Others' PRs": the **Needs your review** row adds "or, after your approval, one of the five real requests below"; the **You approved** row describes the unread marker and that replies no longer pull an approval back; a short list of the five signals with their receipts; the button; rewrite the "Review requests are ignored on purpose" paragraph to name the one exception (a non-bot request for your review after you approved); fix the rule-order sentence to "gone quiet, draft, approved, Reviewable footer, who acted last".

- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: PASS. Then launch `npm run demo` and confirm in the browser that the two cards render, the approved heading reads `You approved (… · 1 new reply)`, and clicking the button moves both cards to plain approved.

- [ ] **Step 6: Commit**
  ```bash
  git add src/server/demo.ts README.md tests/demo.test.ts
  git commit -m "Demo and document approvals that survive replies"
  ```
