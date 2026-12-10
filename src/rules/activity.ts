import type { CommitInput, Config, PrInput } from '../types.js';

const MERGED_BRANCH =
  /^Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'(?: of \S+)? into /i;

/**
 * A commit counts as the user handing work back only when they wrote it and it
 * is not a bare merge of main or of the PR's base branch. This author merges
 * origin/main constantly — 8 of 12 recent commits on PR #2664 — and such a merge
 * is frequently the head commit, so counting it reports "waiting on reviewer"
 * for PRs nobody touched. Repos whose default branch is not main, and stacked
 * PRs, merge their base branch instead.
 */
export function isSubstantiveCommit(commit: CommitInput, me: string, baseRef = 'main'): boolean {
  if (!authoredByMe(commit, me)) return false;
  if (commit.parentCount <= 1) return true;
  const merged = MERGED_BRANCH.exec(commit.messageHeadline)?.[1]?.toLowerCase();
  return merged !== 'main' && merged !== baseRef.toLowerCase();
}

function authoredByMe(commit: CommitInput, me: string): boolean {
  if (commit.authorLogin !== null) return commit.authorLogin === me;
  // 15 older PRs have a null author.user from an unmapped commit email.
  return (commit.authorEmail ?? '').toLowerCase().startsWith(`${me.toLowerCase()}@`);
}

export function isHumanReviewer(login: string, cfg: Config): boolean {
  return login !== cfg.me && !cfg.botLogins.includes(login);
}

type Stamp = { at: string; who: string };

export function lastReviewerActivity(pr: PrInput, cfg: Config): Stamp | null {
  const stamps: Stamp[] = [];

  for (const review of pr.reviews) {
    if (review.state === 'DISMISSED' || review.state === 'PENDING') continue;
    if (!isHumanReviewer(review.author, cfg)) continue;
    stamps.push({ at: review.submittedAt, who: review.author });
  }
  for (const comment of pr.comments) {
    if (!isHumanReviewer(comment.author, cfg)) continue;
    stamps.push({ at: comment.createdAt, who: comment.author });
  }
  for (const thread of pr.threads) {
    if (thread.isResolved) continue;
    if (!isHumanReviewer(thread.lastCommentAuthor, cfg)) continue;
    stamps.push({ at: thread.lastCommentAt, who: thread.lastCommentAuthor });
  }
  return newest(stamps);
}

export type ActivityKind = 'pushed' | 'commented' | 'replied in review' | 'replied in thread';

export interface ActivityOptions {
  /** Count substantive commits the user wrote (not bare merges of main). */
  commits: boolean;
  /** Count the user being the last commenter of a review thread. */
  threads: boolean;
  /**
   * Skip threads someone other than this login or the user started, so a reply
   * to another reviewer is not taken as one to this login.
   */
  threadsWith?: string;
}

/**
 * The newest thing `login` did on the PR: a review, an issue comment, and
 * optionally pushes and review-thread replies. Bots are not filtered; callers
 * name the one person they care about.
 */
export function lastActivityOf(
  pr: PrInput,
  login: string,
  options: ActivityOptions,
): { at: string; what: ActivityKind } | null {
  const stamps: { at: string; what: ActivityKind }[] = [];

  if (options.commits) {
    for (const commit of pr.commits) {
      if (!isSubstantiveCommit(commit, login, pr.baseRef)) continue;
      stamps.push({ at: commit.committedDate, what: 'pushed' });
    }
  }
  for (const comment of pr.comments) {
    if (comment.author !== login) continue;
    stamps.push({ at: comment.createdAt, what: 'commented' });
  }
  for (const review of pr.reviews) {
    if (review.author !== login || review.state === 'PENDING') continue;
    stamps.push({ at: review.submittedAt, what: 'replied in review' });
  }
  if (options.threads) {
    for (const thread of pr.threads) {
      if (thread.lastCommentAuthor !== login) continue;
      const opener = thread.startedBy;
      if (options.threadsWith !== undefined && opener !== null
        && opener !== login && opener !== options.threadsWith) continue;
      stamps.push({ at: thread.lastCommentAt, what: 'replied in thread' });
    }
  }
  return newest(stamps);
}

export function lastMyActivity(
  pr: PrInput,
  cfg: Config,
): { at: string; what: string } | null {
  return lastActivityOf(pr, cfg.me, { commits: true, threads: false });
}

function newest<T extends { at: string }>(stamps: T[]): T | null {
  return stamps.reduce<T | null>(
    (acc, s) => (acc === null || s.at > acc.at ? s : acc),
    null,
  );
}
