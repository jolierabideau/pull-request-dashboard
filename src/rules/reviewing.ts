import type { Classification, Config, PrInput, ReviewInput } from '../types.js';
import { lastActivityOf } from './activity.js';
import { parseFooter } from './footer.js';

type Reviewing = Extract<
  Classification['bucket'], 'review-needs-you' | 'review-waiting-on-author' | 'review-approved' | 'review-quiet'
>;

const DEFAULT_QUIET_AFTER_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/**
 * Sorts someone else's PR, which `cfg.me` has reviewed or commented on, by whose
 * turn it is. Pure: no I/O, `now` is injected. Rules run in order and the first
 * match wins; each pushes a plain-English receipt. GitHub review requests are
 * deliberately not consulted.
 */
export function classifyReviewing(pr: PrInput, cfg: Config, now: Date): Classification {
  const receipts: string[] = [];
  const { author } = pr;
  const me = cfg.me;

  const mine = lastActivityOf(pr, me, { commits: false, threads: true });
  // The author answering another reviewer's thread is not a turn handed to the user,
  // and the user answering another reviewer's thread does not answer the author.
  // Turns are compared only within the threads the two of them share.
  const theirs = lastActivityOf(pr, author, { commits: true, threads: true, threadsWith: me });
  const mineToAuthor = lastActivityOf(pr, me, { commits: false, threads: true, threadsWith: author });

  // 1. A PR nobody has touched for a long while is out of the way.
  const quietDays = Math.floor((now.getTime() - Date.parse(pr.updatedAt)) / MS_PER_DAY);
  if (quietDays > (cfg.quietAfterDays ?? DEFAULT_QUIET_AFTER_DAYS)) {
    receipts.push(`no activity for ${quietDays} days`);
    return done('review-quiet', receipts, pr.updatedAt, 'the last activity');
  }

  // 2. Someone else's draft is not ready for review.
  if (pr.isDraft) {
    receipts.push('draft — not waiting on you');
    return done('review-waiting-on-author', receipts, null, null);
  }

  // 3. A Reviewable footer is a snapshot: it decides only while nothing by the
  // user or the author postdates the review that carries it.
  const footerReview = newestFooterReview(pr);
  if (footerReview !== null) {
    const { review, waitingOn } = footerReview;
    const stale = (mine !== null && mine.at > review.submittedAt)
      || (theirs !== null && theirs.at > review.submittedAt);
    if (!stale) {
      if (waitingOn.includes(me)) {
        receipts.push('Reviewable is waiting on you');
        return done('review-needs-you', receipts, review.submittedAt, `${review.author}'s Reviewable review`);
      }
      receipts.push(`Reviewable is waiting on ${waitingOn.join(' and ')}`);
      return done('review-waiting-on-author', receipts, review.submittedAt, `${review.author}'s Reviewable review`);
    }
  }

  // 4. Reviewable approvals survive pushes, so only a comment from the author
  // that the user has not answered pulls an approval back. Like GitHub, a later
  // comment review keeps the approval; only requesting changes ends it.
  const myVerdict = latestVerdictReview(pr, me);
  if (myVerdict?.state === 'APPROVED') {
    const authorComment = lastActivityOf(pr, author, { commits: false, threads: true, threadsWith: me });
    if (authorComment === null || (mineToAuthor !== null && authorComment.at <= mineToAuthor.at)) {
      receipts.push(`you approved; nothing new from ${author} since`);
      return done('review-approved', receipts, myVerdict.submittedAt, 'you approved');
    }
  }

  // 5. Whoever acted last has handed the ball to the other.
  if (theirs !== null && (mineToAuthor === null || theirs.at > mineToAuthor.at)) {
    const verb = theirs.what === 'pushed' ? 'pushed' : 'replied';
    receipts.push(
      mineToAuthor === null
        ? `${author} ${verb}; you have not acted yet`
        : `${author} ${verb} after your last review`,
    );
    return done('review-needs-you', receipts, theirs.at, `${author}'s latest activity`);
  }
  if (mineToAuthor === null) {
    receipts.push(`no recent activity found from you or ${author}`);
    return done('review-waiting-on-author', receipts, null, null);
  }
  const verb = mineToAuthor.what === 'commented' ? 'commented' : 'reviewed';
  receipts.push(`you ${verb} after ${author}'s last activity`);
  return done('review-waiting-on-author', receipts, mineToAuthor.at, 'your latest review or comment');
}

/** The newest submitted review, by anyone, that carries a Reviewable footer. */
function newestFooterReview(
  pr: PrInput,
): { review: ReviewInput; waitingOn: string[] } | null {
  const newest = [...pr.reviews]
    .filter((r) => r.state !== 'PENDING' && r.state !== 'DISMISSED')
    .filter((r) => parseFooter(r.bodyText) !== null)
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .at(-1);
  if (newest === undefined) return null;
  const waitingOn = parseFooter(newest.bodyText)?.waitingOn ?? [];
  return waitingOn.length > 0 ? { review: newest, waitingOn } : null;
}

/** The user's newest approval or change request; comment reviews leave it standing. */
function latestVerdictReview(pr: PrInput, login: string): ReviewInput | null {
  return [...pr.reviews]
    .filter((r) => r.author === login)
    .filter((r) => r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED')
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .at(-1) ?? null;
}

function done(
  bucket: Reviewing,
  receipts: string[],
  displayTime: string | null,
  ageEvent: string | null,
): Classification {
  return {
    bucket, receipts, displayTime, ageEvent, escalate: null, escalateReviewId: null, verdict: null,
  };
}
