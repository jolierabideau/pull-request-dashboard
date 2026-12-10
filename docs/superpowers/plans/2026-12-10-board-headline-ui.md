# Clearer Board Headline and UI Tidy-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace "N in your court" with a headline that names what needs doing by bucket, fix the Oxford-comma footer bug, and fix the eight smaller UI issues from #7.

**Architecture:** The text the UI shows (headline, age tooltip, check-dot label) is built by pure functions in `client/src/buckets.ts`. Vitest already imports client modules in a node environment (see `tests/notifications-client.test.ts`), so those functions are unit tested. The React components only call them. Two fixes are on the server side: footer parsing and the conflict receipt.

**Tech Stack:** TypeScript, React 19, Vite, Vitest (node environment, no DOM).

**Spec:** `docs/superpowers/specs/2026-12-10-board-headline-ui-design.md`

## Global Constraints

- No change to bucket classification, `yourCourtCount` / `myCourtCount` / `reviewCourtCount`, notifications, or the `(N) PR Dashboard` tab title.
- No new server data or persistence.
- Headline when nothing is waiting: exactly `Nothing needs you right now`.
- Button copy: exactly `Mark as posted to Discord`.
- Check-dot labels: exactly `Checks failing`, `Checks running`, `Checks passing`. No label when `checkDot === 'none'`.
- Collapsed-section summary: `Show N` when closed, `Hide` when open.
- Run `npm test` and `npm run typecheck` before every commit; both must pass.

## Review Focus

1. **Singular vs plural in the headline** ("1 needs your response" vs "2 need your response", "1 review" vs "2 reviews"). Pinned in Task 3's tests.
2. **The user named last after an Oxford comma** must still land the PR in Needs your response. Pinned in Task 1's classify test.
3. **A footer with " and " but no comma** ("alice and bob") must keep working after the regex change. The existing footer test covers it; it must still pass.
4. **A card with no age** (`displayTime === null`) must render no empty tooltip. Pinned in Task 4's `ageTooltip` test.
5. **Unknown mergeability must not hide a failing check.** Pinned in Task 2's test.

---

### Task 1: Fix Oxford-comma splitting in Reviewable footers

**Files:**
- Modify: `src/rules/footer.ts:44-50` (`splitNames`)
- Test: `tests/footer.test.ts`, `tests/classify.test.ts` (describe `classify — court from the footer`)

**Interfaces:** none; `parseFooter`'s signature is unchanged.

- [ ] **Step 1: Write the failing tests**

In `tests/footer.test.ts`:

```ts
it('splits an Oxford-comma list without inventing an "and" login', () => {
  expect(parseFooter(
    'Reviewable status: all files reviewed, 3 unresolved discussions (waiting on alice, bob, and carol).',
  )?.waitingOn).toEqual(['alice', 'bob', 'carol']);
});

it('splits a list without an Oxford comma', () => {
  expect(parseFooter(
    'Reviewable status: all files reviewed, 3 unresolved discussions (waiting on alice, bob and carol).',
  )?.waitingOn).toEqual(['alice', 'bob', 'carol']);
});
```

In `tests/classify.test.ts`, under `classify — court from the footer`:

```ts
it('a footer naming me last after an Oxford comma is my court', () => {
  expect(bucketOf(pr({
    reviews: [review({
      submittedAt: '2026-09-09T00:00:00Z',
      bodyText: 'Reviewable status: all files reviewed, 2 unresolved discussions (waiting on katherinejensen00, merchako, and jolierabideau).',
    })],
  }))).toBe('needs-your-response');
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run tests/footer.test.ts tests/classify.test.ts`
Expected: the Oxford-comma tests FAIL (`"and carol"` / not `needs-your-response`); the no-Oxford-comma test passes.

- [ ] **Step 3: Change the split regex** in `splitNames` to `/,\s*(?:and\s+)?|\s+and\s+/` and update its doc comment to list the Oxford-comma form.

- [ ] **Step 4: Run all tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/rules/footer.ts tests/footer.test.ts tests/classify.test.ts
git commit -m "fix: split Oxford-comma Reviewable footers without a fake login"
```

### Task 2: Stop showing "conflict status unknown"

**Files:**
- Modify: `src/rules/classify.ts:41`
- Test: `tests/classify.test.ts` (describe `classify — mechanical blocks`)

**Interfaces:** none.

- [ ] **Step 1: Write the failing tests**

```ts
it('adds no receipt while mergeability is still being computed', () => {
  const result = classify(pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), none, cfg, NOW);
  expect(result.receipts.join(' ')).not.toMatch(/conflict/i);
});

it('still blocks on a failing check while mergeability is unknown', () => {
  expect(bucketOf(pr({
    mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN',
    checks: [{ name: 'Test', status: 'COMPLETED', conclusion: 'FAILURE' }],
  }))).toBe('blocked-mechanically');
});
```

- [ ] **Step 2: Run to verify the first fails**

Run: `npx vitest run tests/classify.test.ts`
Expected: "adds no receipt…" FAILS; the second passes already (it guards against a regression).

- [ ] **Step 3: Delete the `if (conflict === 'unknown') receipts.push(...)` line.** Leave `conflictState` and the poller's re-request of unknown PRs alone.

- [ ] **Step 4: Run all tests and typecheck.** `npm test && npm run typecheck`. Expected: all pass. If a fixture test in `tests/classify-fixtures.test.ts` asserted the old receipt, update that expectation.

- [ ] **Step 5: Commit**

```bash
git add src/rules/classify.ts tests/
git commit -m "Drop the 'conflict status unknown' receipt; GitHub reports it on most PRs"
```

### Task 3: Bucket-named headline

**Files:**
- Modify: `client/src/buckets.ts` (add `headlineText`)
- Modify: `client/src/App.tsx` (remove `summaryLine` and the `.summary` paragraph; `<h1>` renders `headlineText(board)`)
- Modify: `client/src/main.tsx` (remove the `.summary` rules; `h1` becomes `font-size: 17px; font-weight: 600`)
- Modify: `README.md` (line ~77 "N in your court" in the buckets intro; the paragraph at ~140 "The headline counts both tabs…")
- Create: `tests/board-text.test.ts`

**Interfaces:**
- Produces: `headlineText(board: { items: { bucket: string }[]; reviewing: { bucket: string }[] }): string` in `client/src/buckets.ts`.

Parts, in this order, each left out when its count is zero, joined with ` · `:

| Source | Bucket | Singular / plural |
|---|---|---|
| `items` | `blocked-mechanically` | `1 blocked` / `2 blocked` |
| `items` | `needs-your-response` | `1 needs your response` / `2 need your response` |
| `items` | `ready-to-merge` | `1 ready to merge` / `2 ready to merge` |
| `reviewing` | `review-needs-you` | `1 review waiting on you` / `2 reviews waiting on you` |

When no part is left: `Nothing needs you right now`.

- [ ] **Step 1: Write the failing tests** in `tests/board-text.test.ts`, importing from `../client/src/buckets.js`, with a helper `const b = (...buckets: string[]) => buckets.map((bucket) => ({ bucket }))`:

```ts
it('says nothing needs you when every counted bucket is empty', () => {
  expect(headlineText({ items: b('waiting-on-reviewer', 'draft'), reviewing: b('review-quiet') }))
    .toBe('Nothing needs you right now');
});
it('names each non-empty bucket in order', () => {
  expect(headlineText({
    items: b('ready-to-merge', 'blocked-mechanically', 'needs-your-response', 'needs-your-response'),
    reviewing: b('review-needs-you'),
  })).toBe('1 blocked · 2 need your response · 1 ready to merge · 1 review waiting on you');
});
it('uses the singular verb for one response and the plural noun for reviews', () => {
  expect(headlineText({ items: b('needs-your-response'), reviewing: b('review-needs-you', 'review-needs-you') }))
    .toBe('1 needs your response · 2 reviews waiting on you');
});
it('shows a single part with nothing repeated', () => {
  expect(headlineText({ items: b('ready-to-merge', 'ready-to-merge'), reviewing: [] }))
    .toBe('2 ready to merge');
});
```

- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/board-text.test.ts`. Expected: FAIL, `headlineText` is not exported.

- [ ] **Step 3: Implement `headlineText`** in `buckets.ts`.

- [ ] **Step 4: Wire it into `App.tsx`.** Remove `summaryLine` and `<p className="summary">`; render `<h1>{headlineText(board)}</h1>`. Keep the tab badges and the `document.title` effect as they are. Update the `main.tsx` styles as listed above.

- [ ] **Step 5: Update the README.** Line ~77: the first three buckets "are what the headline counts". Rewrite the paragraph at ~140 to say the headline names each bucket that needs you across both tabs (show the example line and the empty text above), and that each tab label still carries its own count.

- [ ] **Step 6: Run all tests and typecheck.** `npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add client/src/buckets.ts client/src/App.tsx client/src/main.tsx README.md tests/board-text.test.ts
git commit -m "Name the buckets that need you in the headline instead of 'N in your court'"
```

### Task 4: Card clarity: age tooltip, check-dot label, button copy, lighter receipts

**Files:**
- Modify: `client/src/buckets.ts` (add `ageTooltip`, `CHECK_LABEL`)
- Modify: `client/src/Card.tsx`
- Modify: `client/src/main.tsx` (`.receipts` styles)
- Modify: `README.md` (lines ~26, ~103, ~157: `Posted to Discord` → `Mark as posted to Discord`)
- Modify: comments mentioning the button in `tests/demo.test.ts:23`, `tests/classify.test.ts:46`, `src/rules/classify.ts` (~line 31)
- Test: `tests/board-text.test.ts`

**Interfaces:**
- Produces: `ageTooltip(bucket: string, iso: string | null, now: number): string | undefined` and `CHECK_LABEL: Record<'fail' | 'pending' | 'pass', string>` in `client/src/buckets.ts`.

`ageTooltip` returns `undefined` when `iso` is null. Otherwise it returns `<amount> since <event>`. The amount uses the same thresholds and rounding as `ago` in `Card.tsx` (under 1 h → minutes, min 1; under 48 h → hours; else days), spelled out with singular/plural (`1 minute`, `5 hours`, `6 days`). Event per bucket. These are the buckets that ever carry a `displayTime` (see the `done(...)` calls in `src/rules/classify.ts` and `src/rules/reviewing.ts`):

| Bucket | Event |
|---|---|
| `ready-to-merge` | `the approving review` |
| `needs-your-response` | `the reviewer's latest activity` |
| `waiting-on-reviewer` | `your latest activity` |
| `asked-no-looks` | `you posted it to Discord` |
| `review-needs-you` | `the author's latest activity` |
| `review-waiting-on-author` | `your latest review or comment` |
| `review-approved` | `you approved` |
| `review-quiet` | `the last activity` |
| any other | `the last activity` |

- [ ] **Step 1: Write the failing tests** in `tests/board-text.test.ts`:

```ts
const NOW = Date.parse('2026-09-11T12:00:00Z');
it('has no tooltip when the card has no age', () => {
  expect(ageTooltip('draft', null, NOW)).toBeUndefined();
});
it('spells out days and names the event for the bucket', () => {
  expect(ageTooltip('needs-your-response', '2026-09-05T12:00:00Z', NOW))
    .toBe("6 days since the reviewer's latest activity");
});
it('uses the singular unit and the Discord event', () => {
  expect(ageTooltip('asked-no-looks', '2026-09-11T11:00:00Z', NOW))
    .toBe('1 hour since you posted it to Discord');
});
it('uses minutes under an hour', () => {
  expect(ageTooltip('review-approved', '2026-09-11T11:30:00Z', NOW))
    .toBe('30 minutes since you approved');
});
it('labels each check state', () => {
  expect(CHECK_LABEL).toEqual({ fail: 'Checks failing', pending: 'Checks running', pass: 'Checks passing' });
});
```

- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/board-text.test.ts`. Expected: FAIL, not exported.

- [ ] **Step 3: Implement `ageTooltip` and `CHECK_LABEL`** in `buckets.ts`.

- [ ] **Step 4: Use them in `Card.tsx`.**
  - `.age` span gets `title={ageTooltip(item.bucket, item.displayTime, now)}`.
  - The dot gets `role="img"`, `title` and `aria-label` from `CHECK_LABEL` when `checkDot !== 'none'`, and `aria-hidden="true"` otherwise.
  - The button text becomes `Mark as posted to Discord`.

- [ ] **Step 5: Make receipts lighter than asks** in `main.tsx`. Split the shared rule: `.receipts { font-size: 12px; color: #8a867f; }` (dark: `#857f76`); `.asks` keeps `13px` and the body text colour. Check that `#8a867f` on `#fff` stays at or above 3:1 contrast (it is ≈3.6:1).

- [ ] **Step 6: Rename the button in the README and the three code comments.**

- [ ] **Step 7: Run all tests and typecheck.** `npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add client/src/buckets.ts client/src/Card.tsx client/src/main.tsx README.md tests/ src/rules/classify.ts
git commit -m "Explain card ages and check dots, rename the Discord button, lighten receipts"
```

### Task 5: Show/Hide sections and a notifications footer

**Files:**
- Modify: `client/src/App.tsx` (`BucketSections` summary; move `<NotificationControl />` to the end of `<main>` inside `<footer className="page-footer">`)
- Modify: `client/src/main.tsx` (styles below)
- Modify: `README.md` (~171: "under the headline" → "at the bottom of the page")

**Interfaces:** none.

There is no DOM test environment, so this task is checked by typecheck and by looking at the demo.

- [ ] **Step 1: Change the collapsed-section summary** to `<summary><span className="when-closed">Show {inBucket.length}</span><span className="when-open">Hide</span></summary>`, with CSS `details[open] > summary .when-closed, details:not([open]) > summary .when-open { display: none; }`. Leave the **Local branches** `<details>` as it is.

- [ ] **Step 2: Move the notification control into a footer.** Add `.page-footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e6e3dd; font-size: 12px; color: #8a867f; }` (dark border `#35332e`). Drop the negative top margin on `.notify-status`, and drop `.notify-toggle`'s `margin-top` from the shared button rule only if it looks wrong in the footer.

- [ ] **Step 3: Update the README** notifications sentence.

- [ ] **Step 4: Run tests and typecheck.** `npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Look at it.** Run `npm run demo`, open the web URL it prints, and check the following:
  - The headline is one line and no number appears twice above the tabs.
  - A collapsed section reads "Show N", then "Hide" after you click it.
  - Hovering an age or a dot shows its tooltip.
  - No card says "conflict status unknown".
  - The notification control is at the bottom.

  Check light and dark mode. Stop the demo afterwards.

- [ ] **Step 6: Commit**

```bash
git add client/src/App.tsx client/src/main.tsx README.md
git commit -m "Say Show/Hide on collapsed sections and move notifications to a footer"
```

- [ ] **Step 7: Flag the screenshots.** `docs/board-light.png` and `docs/board-dark.png` still show the old headline. If a browser tool is available, retake them from `npm run demo` at the same size and commit; otherwise tell Jolie they need retaking.
