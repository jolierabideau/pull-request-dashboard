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
  // An empty stale board never had good data (the first poll failed or has not
  // run yet); "nothing needs you" would be a false all-clear above the banner.
  const empty = board.items.length === 0 && board.reviewing.length === 0;
  if (board.fetchedAt === null || (board.stale && empty)) return 'No data yet';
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

/** What a card's age measures; it differs by bucket (see `done(...)` in src/rules). */
const AGE_EVENT: Record<string, string> = {
  'ready-to-merge': 'the approving review',
  'needs-your-response': "the reviewer's latest activity",
  'waiting-on-reviewer': 'your latest activity',
  'asked-no-looks': 'you posted it to Discord',
  'review-needs-you': "the author's latest activity",
  'review-waiting-on-author': 'your latest review or comment',
  'review-approved': 'you approved',
  'review-quiet': 'the last activity',
};

/** Tooltip for a card's age, e.g. "6 days since the reviewer's latest activity". */
export function ageTooltip(bucket: string, iso: string | null, now: number): string | undefined {
  if (iso === null) return undefined;
  const { n, unit } = ageAmount(iso, now);
  return `${n} ${unit}${n === 1 ? '' : 's'} since ${AGE_EVENT[bucket] ?? 'the last activity'}`;
}
