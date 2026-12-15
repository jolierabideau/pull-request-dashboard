export const BUCKET_ORDER = [
  'blocked-mechanically', 'needs-your-response', 'ready-to-merge',
  'waiting-on-reviewer', 'asked-no-looks', 'not-asked', 'draft',
] as const;

export type Bucket = (typeof BUCKET_ORDER)[number];

export const BUCKET_LABEL: Record<Bucket, string> = {
  'blocked-mechanically': 'Blocked on you',
  'needs-your-response': 'Needs your response',
  'ready-to-merge': 'Ready to merge',
  'waiting-on-reviewer': 'Waiting on reviewer',
  'asked-no-looks': 'Asked, nobody has looked',
  'not-asked': 'Not asked yet',
  draft: 'Drafts',
};

export const REVIEW_BUCKET_ORDER = [
  'review-needs-you', 'review-waiting-on-author', 'review-approved', 'review-quiet',
] as const;

export type ReviewBucket = (typeof REVIEW_BUCKET_ORDER)[number];

export const REVIEW_BUCKET_LABEL: Record<ReviewBucket, string> = {
  'review-needs-you': 'Needs your review',
  'review-waiting-on-author': 'Waiting on author',
  'review-approved': 'You approved',
  'review-quiet': 'Gone quiet',
};

/** Buckets rendered expanded by default; the rest collapse to one line. */
export const EXPANDED: Set<string> = new Set<Bucket | ReviewBucket>([
  'blocked-mechanically', 'needs-your-response', 'ready-to-merge', 'review-needs-you',
]);

const count = (items: { bucket: string }[], bucket: string): number =>
  items.filter((i) => i.bucket === bucket).length;

/**
 * The board's one-line headline: each bucket that needs you, by name, with
 * empty ones left out — so no number is ever shown twice above the tabs.
 */
export function headlineText(board: {
  items: { bucket: string }[];
  reviewing: { bucket: string }[];
  stale: boolean;
  fetchedAt: string | null;
}): string {
  // No good poll yet (the first failed or has not run): "nothing needs you"
  // would be a false all-clear. A stale board that once had data keeps its
  // `fetchedAt`, so a real all-clear survives a failed poll.
  if (board.fetchedAt === null) return 'No data yet';
  const blocked = count(board.items, 'blocked-mechanically');
  const respond = count(board.items, 'needs-your-response');
  const ready = count(board.items, 'ready-to-merge');
  const reviews = count(board.reviewing, 'review-needs-you');
  const parts: string[] = [];
  if (blocked > 0) parts.push(`${blocked} blocked`);
  if (respond > 0) parts.push(`${respond} ${respond === 1 ? 'needs' : 'need'} your response`);
  if (ready > 0) parts.push(`${ready} ready to merge`);
  if (reviews > 0) parts.push(`${reviews} ${reviews === 1 ? 'review' : 'reviews'} waiting on you`);
  return parts.length === 0 ? 'Nothing needs you right now' : parts.join(' · ');
}

/** A bucket's `<h2>` text: its count, plus how many approvals have a new reply. */
export function bucketHeading(
  label: string,
  items: { afterApproval?: string | null }[],
): string {
  const unread = items.filter((i) => i.afterApproval === 'unread').length;
  const replies = unread === 0 ? '' : ` · ${unread} new ${unread === 1 ? 'reply' : 'replies'}`;
  return `${label} (${items.length}${replies})`;
}

/**
 * The time a Seen click stamps: when the Others' PRs search behind the shown
 * cards started, so the stamp never postdates activity the cards could not
 * show. Falls back to `fetchedAt` only when the board has no such time.
 */
export function seenAsOf(board: { reviewingAsOf: string | null; fetchedAt: string | null }): string | null {
  return board.reviewingAsOf ?? board.fetchedAt;
}

/** Labels for the check dot, which judges every check on the head commit. */
export const CHECK_LABEL: Record<'fail' | 'pending' | 'pass', string> = {
  fail: 'Checks failing', pending: 'Checks running', pass: 'Checks passing',
};

type AgeUnit = 'minute' | 'hour' | 'day';

/** How long ago `iso` was, with the rounding the card's short age uses. */
export function ageAmount(iso: string, now: number): { n: number; unit: AgeUnit } {
  const hours = (now - Date.parse(iso)) / 3_600_000;
  if (hours < 1) return { n: Math.max(1, Math.round(hours * 60)), unit: 'minute' };
  if (hours < 48) return { n: Math.round(hours), unit: 'hour' };
  return { n: Math.round(hours / 24), unit: 'day' };
}

/**
 * Tooltip for a card's age, e.g. "6 days since the reviewer's latest activity".
 * `event` comes from the rule that set the time, since one bucket can be
 * reached by rules that time different events.
 */
export function ageTooltip(event: string | null, iso: string | null, now: number): string | undefined {
  if (iso === null) return undefined;
  const { n, unit } = ageAmount(iso, now);
  return `${n} ${unit}${n === 1 ? '' : 's'} since ${event ?? 'the last activity'}`;
}
