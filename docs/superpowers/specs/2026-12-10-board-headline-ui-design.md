# Clearer board headline and UI tidy-up — design

Issue: [#7](https://github.com/jolierabideau/pull-request-dashboard/issues/7)

## Why

The top of the board reads "2 in your court / 2 on your PRs". "In your court" is
never explained, "on your PRs" doesn't say what is on them, and the same number
can show up twice in a row. A first-time user should be able to tell what needs
them without reading the README. The rest of the issue is smaller UI noise found
during the same audit, plus one real bug in the Reviewable footer parser.

## Goals

- The headline names what needs doing, by bucket, and never repeats a number.
- The Oxford-comma footer bug is fixed and covered by a test.
- The eight smaller UI issues in #7 are addressed.
- The README matches the new UI.

## Non-goals

- No change to which PRs land in which bucket, or to what counts as "needs you"
  (notifications, the tab-title count, and `yourCourtCount` stay as they are).
- No new server data or persistence.

## Anti-goals

- A headline that hides "ready to merge" behind "needs you".
- Hiding information that a user acts on (a real merge conflict, a failing check).

## Approaches considered (headline)

- **A. One line, plain counts:** "2 of your PRs need you · 1 review waiting on you".
  Short, but "need you" still lumps ready-to-merge in with blocked.
- **B. Keep the headline, show the breakdown only when both parts are non-zero.**
  Smallest change, but keeps the "in your court" jargon.
- **C. Name the buckets (chosen).** Says what to do next directly. Longer, but
  zero-count parts are left out, so typical lines stay short.

Jolie picked C.

## Design

### Headline (`client/src/App.tsx`)

One `<h1>` line built from the expanded buckets, zero counts left out, in
bucket order:

> 1 blocked · 2 need your response · 1 ready to merge · 1 review waiting on you

With nothing in any of them: **"Nothing needs you right now"**.

- Counts are computed in the client from `board.items` / `board.reviewing`;
  the server's totals are unchanged.
- Verbs agree with the count ("1 needs your response", "2 need your response";
  "1 review", "2 reviews").
- `summaryLine()` and the `.summary` paragraph are removed.
- Tab badges and the `(N) PR Dashboard` tab title stay: different place,
  different job. *(My call.)*
- The `<h1>` is styled smaller than today, since it is now a sentence. *(My call.)*

### Other fixes

1. **Collapsed sections.** `<summary>` reads "Show N" when closed and "Hide"
   when open, swapped with CSS on `details[open]`, no React state. *(My call.)*
2. **Oxford-comma bug** (`src/rules/footer.ts`). Split on
   `/,\s*(?:and\s+)?|\s+and\s+/`. Test in `tests/footer.test.ts` with
   "alice, bob, and carol" → `["alice", "bob", "carol"]`, and a case where the
   user is named last after an Oxford comma.
3. **"conflict status unknown".** Drop the receipt in `src/rules/classify.ts`;
   a real conflict still shows. Showing it only "if it lasts" would need new
   stored state, which isn't worth it here. *(My call.)* Revised in review:
   ready-to-merge cards still say "merge conflicts not checked yet", because
   UNKNOWN is not clean and that card invites a merge.
4. **Card age.** Add a `title` tooltip saying what the age measures. The
   timestamp differs by rule (and one bucket can be reached by rules timing
   different events), so each rule sends the wording as `ageEvent` with
   `displayTime`, e.g. "6 days since the reviewer's latest activity",
   "… since you posted it to Discord", "… since you approved". No tooltip when
   there is no age. *(My call.)*
5. **Receipts vs asks.** Receipts get lighter and smaller; asks keep the
   current weight and colour so the action items stand out. *(My call.)*
6. **Discord button** reads "Mark as posted to Discord".
7. **Check dot** gets `title` and `aria-label`: "Checks failing",
   "Checks running", "Checks passing". No label (and `aria-hidden`) when there
   are no checks. Not "required" — `checkDot` looks at every check.
8. **Notification control** moves out of the header into a small footer at the
   bottom of the page. *(My call.)*

### README

Rewrite the headline paragraph (around "The headline counts both tabs…") and
the "N in your court" mention in the buckets section to describe the new line.
Rename the **Posted to Discord** button references. Update the notifications
note that says the control is "under the headline".

## Left to the builder

Exact CSS values, the full per-bucket age wording, and whether the headline
helper lives in `App.tsx` or `buckets.ts`.
