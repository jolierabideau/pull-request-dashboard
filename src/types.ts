export type ReviewState =
  | 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';

export interface Footer {
  /** 'all' when every file is reviewed, else the partial counts. */
  files: 'all' | { reviewed: number; total: number };
  /** 'resolved' when no discussions are open, else the open count. */
  discussions: 'resolved' | { unresolved: number };
  /** Logins named in "(waiting on ...)". Empty when the clause is absent. */
  waitingOn: string[];
  /** True only for the literal "complete!" form. */
  complete: boolean;
}

export interface ReviewInput {
  id: string;
  author: string;
  state: ReviewState;
  submittedAt: string;
  /** Markdown source; `bodyText` is the plain text the footer parser reads. */
  body: string;
  bodyText: string;
  lastEditedAt: string | null;
}

export interface CommentInput { author: string; createdAt: string; body: string }

export interface CommitInput {
  oid: string;
  committedDate: string;
  authorLogin: string | null;
  authorEmail: string | null;
  messageHeadline: string;
  parentCount: number;
}

export interface ThreadInput {
  isResolved: boolean;
  /** Login of whoever wrote the thread's first comment; null when not known. */
  startedBy: string | null;
  /** When the thread's first comment was published; null when not known. */
  startedAt: string | null;
  lastCommentAuthor: string;
  lastCommentAt: string;
  lastCommentBody: string;
  /**
   * The thread's newest comments, oldest first, ending with the last comment.
   * When absent, only the last comment is known.
   */
  recentComments?: CommentInput[];
}

export interface ReviewRequestInput {
  at: string;
  /** Who asked; null when GitHub reports no actor. */
  actor: string | null;
  reviewer: string;
  /** Set when this event withdrew the request rather than made it. */
  removed?: true;
}

export interface CheckContext {
  name: string;
  status: string;
  conclusion: string | null;
}

export interface PrInput {
  /** The `owner/name` the PR lives in. Together with `number` it identifies the PR. */
  repo: string;
  number: number;
  title: string;
  url: string;
  /** Login of the PR's author; 'unknown' when GitHub reports none. */
  author: string;
  /** When GitHub last recorded any activity on the PR (ISO 8601). */
  updatedAt: string;
  isDraft: boolean;
  headOid: string;
  /** The branch the PR merges into. */
  baseRef: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus: string;
  reviews: ReviewInput[];
  comments: CommentInput[];
  commits: CommitInput[];
  threads: ThreadInput[];
  reviewRequests: ReviewRequestInput[];
  checks: CheckContext[];
}

export interface BranchInput {
  /** `owner/name` of the clone the branch lives in. */
  repo: string;
  name: string;
  upstreamGone: boolean;
  aheadOfMain: number;
  prNumber: number | null;
}

export interface LocalState { discordPostedAt: string | null }

export type Bucket =
  | 'blocked-mechanically'
  | 'needs-your-response'
  | 'ready-to-merge'
  | 'waiting-on-reviewer'
  | 'asked-no-looks'
  | 'not-asked'
  | 'draft'
  | 'review-needs-you'
  | 'review-waiting-on-author'
  | 'review-approved'
  | 'review-quiet'
  | 'unsubmitted-branch'
  | 'dead-branch';

export type EscalationReason =
  | 'commented-no-footer'
  | 'approved-with-blocking-language';

export interface ClaudeVerdict {
  court: 'me' | 'reviewer';
  blockingCount: number;
  asks: string[];
  confidence: 'high' | 'low';
}

export interface Classification {
  bucket: Bucket;
  receipts: string[];
  displayTime: string | null;
  /** What `displayTime` measures, for the age tooltip, e.g. "the approving review". */
  ageEvent: string | null;
  escalate: EscalationReason | null;
  /** Which review the escalation is about. Non-null exactly when escalate is. */
  escalateReviewId: string | null;
  verdict: ClaudeVerdict | null;
  /**
   * Set only on reviewing items whose latest verdict from the user is an
   * approval: 'request' when something after it asks for the user again,
   * 'unread' when the author only replied, 'clear' otherwise.
   */
  afterApproval: 'unread' | 'request' | 'clear' | null;
}

/** What the user has marked on a PR they are reviewing. */
export interface ReviewLocalState { seenAt: string | null }

export interface Config {
  /** Orgs whose repos are all searched. */
  orgs?: string[];
  /**
   * Individual repos to search, as `owner/name`. With `orgs` omitted this is
   * the single-repo (multi-org off) setup. `orgs` and `repos` together must
   * name at least one entry.
   */
  repos?: string[];
  /** Each root's immediate subdirectories are scanned for git clones. */
  localRepoRoots?: string[];
  /** Individual clone paths, for repos outside any root above. */
  localRepoPaths?: string[];
  /**
   * `owner/name` of the repo this dashboard tracked before multi-org support.
   * Used only to carry pre-#5 Discord stamps forward; may be dropped once
   * upgraded.
   */
  homeRepo?: string;
  me: string;
  botLogins: string[];
  pollIntervalMs: number;
  staleAfterHours: number;
  /** Others' PRs with no activity for this many days go quiet. Defaults to 30. */
  quietAfterDays?: number;
}
