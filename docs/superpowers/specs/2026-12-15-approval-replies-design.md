# Keep an approval through acknowledging replies — design

Issue: [#11](https://github.com/jolierabideau/pull-request-dashboard/issues/11)

## Why

After Jolie approves someone else's PR, any comment from the author that she
has not answered moves the PR back to **Needs your review**
(`src/rules/reviewing.ts`, rule 4). Most such comments only acknowledge the
review ("Thanks! Done / Confirmed"), so the PR is counted in the headline and
fires a notification even though nothing is asked of her and GitHub still shows
`reviewDecision: APPROVED`. Example: paranext/paranext-core#3105, where every
`?` in the author's reply sits inside a `>` quote of her own review, and the
reply opens with `@jolierabideau Thanks for the review!` — so tags alone are no
signal either.

She still wants to know when something after her approval really asks
something of her.

## Goals

- An approved PR stays in **You approved** when the author only replies. It
  gets an unread marker and a receipt, does not count in the headline, and
  does not notify.
- An approved PR returns to **Needs your review** only on a real request, with
  a plain-English receipt naming which one.
- A **Seen, still approved** button lets her overrule the rules for everything
  up to now.

## Non-goals

- A "Mentioned" badge or notifications API integration for PRs she is not
  reviewing (possible follow-up in the issue).
- Any change to classification before she approves, to her own PRs, or to
  what happens after she requests changes.
- Using Claude to judge replies (see Approaches).

## Anti-goals

- Missing a real question after approval because it was phrased as a reply.
  The Seen button exists for the opposite error (false alarms); false silences
  have no safety net, so when in doubt a rule should bring the PR back.
- Pushes withdrawing an approval. They don't today and must not start.

## Approaches considered

1. **Fixed rules only (chosen).** The five request signals below, deterministic
   and free, each covered by a test. Edge cases go wrong ("Any other
   thoughts?" brings it back; "Let me know if you disagree." doesn't); the Seen
   button absorbs false alarms.
2. **Fixed rules plus Claude for the `?` check.** A `?` outside quotes would be
   confirmed by Claude through the existing `src/claude/escalate.ts` path. More
   accurate on rhetorical questions, but adds an API call, network dependency
   and a settle delay. Easy to add later if the `?` rule proves noisy.
3. **Claude reads every post-approval author reply.** Catches requests without
   a `?`, but costs a call per thank-you and makes outcomes untestable.

Jolie picked 1.

## Design

### The baseline

When her latest verdict review (APPROVED or CHANGES_REQUESTED; COMMENT reviews
leave it standing, as today) is APPROVED, compute:

```
baseline = max(latest approval time,
               her latest activity toward the author (mineToAuthor),
               her Seen time for this PR, if any)
```

Only activity strictly after `baseline` is considered below. Pushes are never
considered.

### Real requests (PR → Needs your review)

Any of these, after the baseline, brings the PR back. Every one that fires adds
its own receipt (so two signals give two receipts). `displayTime` is the newest
triggering event; `ageEvent` names it.

| # | Signal | Receipt |
|---|--------|---------|
| 1 | A `ReviewRequestedEvent` whose requested reviewer is her, by an actor who is not her, not in `botLogins`, and not missing | `<actor> asked for your review again` |
| 2 | An author comment, author review body, or author's last comment in a thread she started, containing a **question** (below) | `<author> asked a question after your approval` |
| 3 | An unresolved thread the author started after the baseline | `<author> opened a review thread` |
| 4 | A comment, review body, or last thread comment by someone other than the author, her, or a `botLogins` entry, that **mentions** her | `<who> mentioned you` |
| 5 | A review with a Reviewable footer, submitted after the baseline, whose `waitingOn` includes her | `Reviewable is waiting on you` |

Signal 1 *(my call)*: requests with no actor or from a bot are treated as automatic and ignored. No guard against requests that land near a push: GitHub does not re-request someone who has already reviewed, so a push alone should not produce one. The README's "Review requests are ignored on purpose" paragraph is rewritten to name this one exception.

Signal 3 deliberately leaves out the author merely replying in a thread she started: on these Reviewable-heavy repos threads often stay unresolved on GitHub (9 of 13 on #2180), so a plain "Done" there would be a false alarm. Such a reply brings the PR back only through signal 2 (a question) and otherwise makes it unread. Jolie chose this.

Signal 5 is Jolie's answer to the footer question: once she has approved, the
footer is just one more request signal. A footer naming anyone else (or none)
leaves the PR approved. Concretely, in `classifyReviewing` the approval branch
runs **before** today's rule 3 (footer) when her latest verdict is APPROVED;
rule 3 continues to apply unchanged when it isn't.

**Question:** the body (markdown, see Data) contains a `?` after removing:
lines whose first non-space character is `>`; fenced code blocks (```` ``` ````
and `~~~`); inline code spans; URLs (`https?://\S+`, plus the target of
markdown links `](...)`); HTML comments (`<!-- ... -->`).

**Mention:** `@<me>` (case-insensitive, not followed by a login character
`[A-Za-z0-9-]`) in a body after the same stripping. A mention inside a quote
does not count. *(My call: quoting a tag isn't tagging.)*

Resolved threads are ignored for signals 2–4. *(My call: an author who replies
"Done" and resolves the thread has closed it, not asked.)*

### Approved, with a new reply (unread)

If none of the requests fired but the author did anything other than push after
the baseline — an issue comment, a review, or a last thread comment in a thread
started by her or the author (today's `threadsWith: me` scope) — the PR stays in
`review-approved` with:

- receipt `<author> replied after your approval`
- `displayTime` = that reply, `ageEvent` = `<author>'s reply`
- a new classification field marking it unread (below)

Otherwise it is plain approved, as today (`you approved; nothing new from
<author> since`). If she has clicked Seen, the plain receipt reads `you marked
it seen; still approved`. *(My call.)*

### New classification field

`Classification` (and the server's `BoardItem` and the client's `BoardItem`)
gain:

```ts
/** Set only on reviewing items whose latest verdict from the user is an approval. */
afterApproval: 'unread' | 'request' | 'clear' | null;
```

`'unread'` and `'request'` show the Seen button. `null` everywhere else
(own PRs, unapproved reviews, quiet, drafts).

### Quiet and draft

Rules 1 (quiet) and 2 (draft) still run first and are unchanged. A request on a
draft is not acted on. *(My call: matches today.)*

### Data (`src/github/query.ts`, `src/github/client.ts`, `src/types.ts`)

GraphQL `bodyText` is rendered plain text and drops `>` quotes and code
fences, so the question and mention checks need the markdown `body`:

- `comments`: add `body` → `CommentInput.body`.
- `reviews`: add `body` → `ReviewInput.body` (keep `bodyText` for the footer
  parser).
- `reviewThreads`: opener adds `createdAt` → `ThreadInput.startedAt`; last
  comment adds `body` → `ThreadInput.lastCommentBody`.
- New `timelineItems(last: 30, itemTypes: [REVIEW_REQUESTED_EVENT])` with
  `createdAt`, `actor { login }`, `requestedReviewer { ... on User { login } }`
  → `PrInput.reviewRequests: { at: string; actor: string; reviewer: string }[]`
  (team requests have no User login and are dropped).

Only the last comment of each thread is read, so a mention earlier in a thread
is missed. *(My call: accepted to keep the query small.)* Test fixtures and
`scripts/capture-fixtures.ts` need the new fields; existing fixture-based tests
must keep their current buckets.

### Seen, still approved

- **Store** (`src/store/db.ts`): table `review_seen (pr_key TEXT PRIMARY KEY,
  seen_at TEXT NOT NULL)`; `getReviewSeenAt(pr)`, `setReviewSeenAt(pr, at)`.
  Overwrites; never cleared. It only matters while her latest verdict is an
  approval; a later approval moves the baseline past it anyway.
- **Classifier input:** `classifyReviewing(pr, cfg, now, local: { seenAt:
  string | null })`, mirroring how `classify` receives `LocalState`. The
  poller's `buildBoard` reads it from the store.
- **Route:** `POST /api/pr/:owner/:name/:number/seen` with body `{ asOf }`,
  the `fetchedAt` of the board she was looking at. Validated like the Discord
  route; `asOf` must parse as a date and not be in the future (else 400). Stores
  `asOf`, then `poller.refresh()`. *(My call: stamping the click time would
  silently mark as seen anything that reached GitHub after the last poll.)*
- **Client:** `markSeen(repo, number, asOf)` in `client/src/api.ts`; a
  **Seen, still approved** button on reviewer cards whose `afterApproval` is
  `'unread'` or `'request'`, calling it then `onChange()`.

### Card and bucket UI (`client/src/Card.tsx`, `client/src/App.tsx`)

- Unread approved card: a small "New reply" marker in the card head (text, not
  colour alone), plus the button.
- **You approved** is collapsed by default. When it holds unread cards, its
  heading says so: `You approved (4 · 1 new reply)`. *(My call: otherwise the
  marker is hidden behind a collapsed section.)*
- No change to the headline, tab title count, or notifications: they already
  count only `review-needs-you`. A PR brought back by a request notifies as
  any move to `review-needs-you` does today.

### Demo board and README

`src/server/demo.ts` gains one unread approved card and one brought back by a
request. The README's description of the Others' PRs buckets gains the unread
state, the five signals, and the button. *(My call.)*

## Acceptance

- #3105's current data (captured as a fixture) classifies as `review-approved`
  with `afterApproval: 'unread'`: not in the headline, no notification.
- Each of the five signals moves an approved PR to `review-needs-you` with its
  receipt, one test each in `tests/reviewing.test.ts`, plus negatives: `?` only
  in a quote, code, or URL; a mention only in a quote; a mention by the author
  or a bot; a footer naming someone else; a request event before the approval;
  activity at or before the Seen time.
- Clicking Seen clears the marker (and a request) until new activity after the
  click. Covered by store, route and classifier tests.
- A push after approval still leaves the PR approved with no unread marker.

## Left to the builder

- Exact markdown-stripping implementation and where it lives (a small pure
  module under `src/rules/` is natural).
- Marker and button styling, within the existing card look.
- How the poller threads `seenAt` through `buildBoard` and its tests.
