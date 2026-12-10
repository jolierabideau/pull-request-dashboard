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
}): string {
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
