import type {
  Classification, CommentInput, Config, PrInput, ReviewInput, ReviewLocalState, ThreadInput,
} from '../types.js';
import { lastActivityOf } from './activity.js';
import { parseFooter } from './footer.js';
import { hasQuestion, mentions } from './markdown-scan.js';

type Reviewing = Extract<
  Classification['bucket'], 'review-needs-you' | 'review-waiting-on-author' | 'review-approved' | 'review-quiet'
>;

const DEFAULT_QUIET_AFTER_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/**
 * Sorts someone else's PR, which `cfg.me` has reviewed or commented on, by whose
 * turn it is. Pure: no I/O, `now` and the user's Seen stamp are injected. Rules
 * run in order and the first match wins; each pushes a plain-English receipt.
 * GitHub review requests are consulted only after the user has approved, as one
 * of the signals that bring an approved PR back (see `classifyApproved`).
 */
export function classifyReviewing(
  pr: PrInput,
  cfg: Config,
  now: Date,
  local: ReviewLocalState = { seenAt: null },
): Classification {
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

  // 3. Once the user has approved, the author replying keeps the approval; only
  // a real request brings it back. Like GitHub, a later comment review keeps
  // the approval; only requesting changes ends it.
  const myVerdict = latestVerdictReview(pr, me);
  if (myVerdict?.state === 'APPROVED') return classifyApproved(pr, cfg, myVerdict, local);

  // 4. A Reviewable footer is a snapshot: it decides only while nothing by the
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

interface Ask { at: string; receipt: string }

interface Post { who: string; at: string; body: string; threadBy: string | null | undefined }

/**
 * An approved PR stays approved through anything the author says, marked
 * unread when they replied, and returns to the user only on a real request.
 * Only activity strictly after the baseline counts: the approval, the user's
 * latest word to the author, or the user's Seen stamp, whichever is newest.
 * A word to the author is a comment in a thread the two of them share, or a
 * comment or review that mentions the author; a remark to a co-reviewer is not.
 * Times are compared as instants, since the Seen stamp is stored with
 * milliseconds (`…:00.000Z`) and GitHub's times without (`…:00Z`).
 * Pushes never count; Reviewable approvals survive them.
 */
function classifyApproved(
  pr: PrInput,
  cfg: Config,
  approval: ReviewInput,
  local: ReviewLocalState,
): Classification {
  const { author } = pr;
  const me = cfg.me;
  const posts = allPosts(pr);
  // A thread someone else started is between them and whoever replies in it.
  // One whose opener is unknown counts as shared, as in `lastActivityOf`.
  const shared = (p: Post) => p.threadBy === null || p.threadBy === me || p.threadBy === author;
  const myWord = posts
    .filter((p) => p.who === me
      && (p.threadBy === undefined ? mentions(p.body, author) : shared(p)))
    .map((p) => p.at);
  const baseline = Math.max(
    ...[approval.submittedAt, ...myWord, local.seenAt]
      .filter((at): at is string => typeof at === 'string')
      .map((at) => Date.parse(at)),
  );
  const since = posts
    .filter((p) => Date.parse(p.at) > baseline)
    .sort((a, b) => a.at.localeCompare(b.at));

  const requests = requestsSince(pr, cfg, baseline, since);
  if (requests.length > 0) {
    const newest = requests.reduce((a, r) => (r.at > a.at ? r : a));
    return done('review-needs-you', requests.map((r) => r.receipt), newest.at, newest.receipt, 'request');
  }

  const reply = since.filter((p) => p.who === author && (p.threadBy === undefined || shared(p))).at(-1);
  if (reply !== undefined) {
    return done(
      'review-approved', [`${author} replied after your approval`], reply.at, `${author}'s reply`, 'unread',
    );
  }

  const receipt = local.seenAt !== null && Date.parse(local.seenAt) === baseline
    ? 'you marked it seen; still approved'
    : `you approved; nothing new from ${author} since`;
  return done('review-approved', [receipt], approval.submittedAt, 'you approved', 'clear');
}

/**
 * Every comment and submitted review, plus each unresolved thread's recent
 * comments; `threadBy` is the thread's opener, undefined outside threads.
 * Resolved threads are closed, not asks.
 */
function allPosts(pr: PrInput): Post[] {
  return [
    ...pr.comments.map((c) => ({ who: c.author, at: c.createdAt, body: c.body, threadBy: undefined })),
    ...pr.reviews
      .filter((r) => r.state !== 'PENDING')
      .map((r) => ({ who: r.author, at: r.submittedAt, body: r.body, threadBy: undefined })),
    ...pr.threads
      .filter((t) => !t.isResolved)
      .flatMap((t) => threadComments(t)
        .map((c) => ({ who: c.author, at: c.createdAt, body: c.body, threadBy: t.startedBy }))),
  ];
}

function threadComments(t: ThreadInput): CommentInput[] {
  return t.recentComments
    ?? [{ author: t.lastCommentAuthor, createdAt: t.lastCommentAt, body: t.lastCommentBody }];
}

/**
 * Everything after `baseline` that asks something of the user, in signal
 * order. `posts` are those written after the baseline, oldest first.
 */
function requestsSince(pr: PrInput, cfg: Config, baseline: number, posts: Post[]): Ask[] {
  const { author } = pr;
  const me = cfg.me;
  const isBot = (login: string) => cfg.botLogins.includes(login);
  const requests: Ask[] = [];

  // 1. Someone asked for the user's review again. Requests with no actor, or
  // from a bot or the user, are automatic. A request withdrawn since is void.
  const lastRemoved = pr.reviewRequests
    .filter((req) => req.reviewer === me && req.removed === true)
    .reduce<string | undefined>((a, req) => newer(a, req.at), undefined);
  const byActor = new Map<string, string>();
  for (const req of pr.reviewRequests) {
    if (req.removed === true || req.reviewer !== me) continue;
    if (req.actor === null || req.actor === me || isBot(req.actor)) continue;
    if (Date.parse(req.at) <= baseline) continue;
    if (lastRemoved !== undefined && lastRemoved >= req.at) continue;
    byActor.set(req.actor, newer(byActor.get(req.actor), req.at));
  }
  for (const [actor, at] of byActor) requests.push({ at, receipt: `${actor} asked for your review again` });

  // 2. The author asked a question outside quotes and code, in a comment, a
  // review, or a thread the user started. A thread whose opener is unknown
  // counts as the user's, as in `lastActivityOf`: a missed ask is worse than
  // a false alarm.
  const questions = posts.filter((p) => p.who === author
    && (p.threadBy === undefined || p.threadBy === null || p.threadBy === me) && hasQuestion(p.body));
  if (questions.length > 0) {
    requests.push({ at: questions.at(-1)!.at, receipt: `${author} asked a question after your approval` });
  }

  // 3. The author opened a new review thread.
  const opened = pr.threads
    .filter((t) => !t.isResolved && t.startedBy === author && t.startedAt !== null
      && Date.parse(t.startedAt) > baseline)
    .map((t) => t.startedAt as string);
  if (opened.length > 0) {
    requests.push({ at: opened.reduce((a, b) => newer(a, b)), receipt: `${author} opened a review thread` });
  }

  // 4. Someone other than the author, the user, or a bot mentioned the user.
  const byMentioner = new Map<string, string>();
  for (const p of posts) {
    if (p.who === author || p.who === me || isBot(p.who) || !mentions(p.body, me)) continue;
    byMentioner.set(p.who, newer(byMentioner.get(p.who), p.at));
  }
  for (const [who, at] of byMentioner) requests.push({ at, receipt: `${who} mentioned you` });

  // 5. The newest Reviewable footer, if after the baseline, is waiting on the
  // user. A newer footer replaces an older one.
  const footer = newestFooter(pr);
  if (footer !== null && Date.parse(footer.review.submittedAt) > baseline && footer.waitingOn.includes(me)) {
    requests.push({ at: footer.review.submittedAt, receipt: 'Reviewable is waiting on you' });
  }

  return requests;
}

function newer(a: string | undefined, b: string): string {
  return a !== undefined && a > b ? a : b;
}

/** The newest submitted review, by anyone, that carries a Reviewable footer. */
function newestFooter(pr: PrInput): { review: ReviewInput; waitingOn: string[] } | null {
  const newest = [...pr.reviews]
    .filter((r) => r.state !== 'PENDING' && r.state !== 'DISMISSED')
    .filter((r) => parseFooter(r.bodyText) !== null)
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .at(-1);
  if (newest === undefined) return null;
  return { review: newest, waitingOn: parseFooter(newest.bodyText)?.waitingOn ?? [] };
}

/** Like `newestFooter`, but only a footer that waits on someone. */
function newestFooterReview(pr: PrInput): { review: ReviewInput; waitingOn: string[] } | null {
  const footer = newestFooter(pr);
  return footer !== null && footer.waitingOn.length > 0 ? footer : null;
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
  afterApproval: Classification['afterApproval'] = null,
): Classification {
  return {
    bucket, receipts, displayTime, ageEvent, escalate: null, escalateReviewId: null, verdict: null, afterApproval,
  };
}
