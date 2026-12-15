import { describe, expect, it } from 'vitest';
import { classifyReviewing } from '../src/rules/reviewing.js';
import { lastActivityOf } from '../src/rules/activity.js';
import type {
  Classification, CommitInput, Config, PrInput, ReviewInput, ReviewRequestInput, ThreadInput,
} from '../src/types.js';

const cfg: Config = {
  orgs: ['paranext'],
  me: 'jolierabideau', botLogins: ['devin-ai-integration'],
  pollIntervalMs: 180000, staleAfterHours: 48,
};
const ALICE = 'alice';
const NOW = new Date('2026-09-11T12:00:00Z');

const commit = (over: Partial<CommitInput>): CommitInput => ({
  oid: 'abc', committedDate: '2026-09-01T00:00:00Z',
  authorLogin: ALICE, authorEmail: null, messageHeadline: 'PT-1: real work', parentCount: 1,
  ...over,
});

const pr = (over: Partial<PrInput>): PrInput => ({
  repo: 'paranext/paranext-core', number: 1, title: 't', url: 'u',
  author: ALICE, updatedAt: '2026-09-10T00:00:00Z', isDraft: false, headOid: 'abc', baseRef: 'main',
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  reviews: [], comments: [], commits: [commit({})], threads: [], reviewRequests: [], checks: [], ...over,
});

const review = (over: Partial<ReviewInput>): ReviewInput => ({
  id: 'r1', author: cfg.me, state: 'COMMENTED',
  submittedAt: '2026-09-05T00:00:00Z', body: '', bodyText: '', lastEditedAt: null, ...over,
});

const thread = (over: Partial<ThreadInput>): ThreadInput => ({
  isResolved: false, startedBy: cfg.me, lastCommentAuthor: cfg.me,
  lastCommentAt: '2026-09-05T00:00:00Z', startedAt: null, lastCommentBody: '', ...over,
});

const footer = (waitingOn: string) =>
  `Reviewable status: all files reviewed, 1 unresolved discussion (waiting on ${waitingOn}).`;

const classify = (input: PrInput, config: Config = cfg) => classifyReviewing(input, config, NOW);

const expectUnread = (result: Classification, displayTime: string) => {
  expect(result.bucket).toBe('review-approved');
  expect(result.afterApproval).toBe('unread');
  expect(result.receipts).toEqual([`${ALICE} replied after your approval`]);
  expect(result.displayTime).toBe(displayTime);
  expect(result.ageEvent).toBe(`${ALICE}'s reply`);
};

const daysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();

describe('classifyReviewing — Reviewable footer', () => {
  it('needs you when the newest footer names the user', () => {
    const result = classify(pr({
      reviews: [review({ author: ALICE, bodyText: footer(cfg.me), submittedAt: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts).toContain('Reviewable is waiting on you');
    expect(result.displayTime).toBe('2026-09-06T00:00:00Z');
    // The time is the footer review's, which need not be the author's.
    expect(result.ageEvent).toBe(`${ALICE}'s Reviewable review`);
  });

  it('waits on the author when the footer names the author', () => {
    const result = classify(pr({
      reviews: [review({ bodyText: footer(ALICE), submittedAt: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.receipts).toContain(`Reviewable is waiting on ${ALICE}`);
  });

  it('reads a footer posted by a bot', () => {
    const result = classify(pr({
      reviews: [review({
        author: 'devin-ai-integration', bodyText: footer(cfg.me), submittedAt: '2026-09-06T00:00:00Z',
      })],
    }));
    expect(result.bucket).toBe('review-needs-you');
  });

  it('does not pull an approval back when the footer names someone else', () => {
    const result = classify(pr({
      reviews: [
        review({ id: 'a', state: 'APPROVED', submittedAt: '2026-09-04T00:00:00Z' }),
        review({ id: 'f', author: ALICE, bodyText: footer(ALICE), submittedAt: '2026-09-06T00:00:00Z' }),
      ],
    }));
    expect(result.bucket).toBe('review-approved');
    expect(result.afterApproval).toBe('unread');
  });

  it('falls through when the author pushed after the footer review', () => {
    const result = classify(pr({
      reviews: [review({ bodyText: footer(ALICE), submittedAt: '2026-09-06T00:00:00Z' })],
      commits: [commit({ committedDate: '2026-09-07T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts.join(' ')).toContain('pushed after your last review');
  });

  it('falls through when the user acted after the footer review', () => {
    const result = classify(pr({
      reviews: [review({ author: ALICE, bodyText: footer(cfg.me), submittedAt: '2026-09-06T00:00:00Z' })],
      comments: [{ author: cfg.me, createdAt: '2026-09-07T00:00:00Z', body: '' }],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('ignores a footer that names nobody', () => {
    const result = classify(pr({
      reviews: [review({
        author: ALICE, submittedAt: '2026-09-06T00:00:00Z',
        bodyText: 'Reviewable status: complete! all files reviewed, all discussions resolved',
      })],
      commits: [commit({ committedDate: '2026-09-07T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts.join(' ')).not.toContain('Reviewable');
  });
});

describe('classifyReviewing — review requests are ignored before an approval', () => {
  it('leaves a requested PR where the author acting last puts it', () => {
    const result = classify({
      ...pr({
        reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
        commits: [commit({ committedDate: '2026-09-06T00:00:00Z' })],
      }),
      requestedReviewers: [cfg.me],
    } as PrInput);
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts.join(' ')).not.toContain('re-requested');
  });

  it('waits on the author for a requested PR where the user acted last', () => {
    const result = classify({
      ...pr({ reviews: [review({})] }),
      requestedReviewers: [cfg.me],
    } as PrInput);
    expect(result.bucket).toBe('review-waiting-on-author');
  });
});

describe('classifyReviewing — drafts', () => {
  it('waits on the author for a draft whose author pushed after the user', () => {
    const result = classify(pr({
      isDraft: true,
      reviews: [review({})],
      commits: [commit({ committedDate: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.receipts).toEqual(['draft — not waiting on you']);
  });

  it('beats a footer that names the user', () => {
    const result = classify(pr({
      isDraft: true,
      reviews: [review({ author: ALICE, bodyText: footer(cfg.me), submittedAt: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });
});

describe('classifyReviewing — gone quiet', () => {
  const stale = (days: number, over: Partial<PrInput> = {}) =>
    pr({ updatedAt: daysAgo(days), reviews: [review({})], ...over });

  it('uses the normal rules at 29 days', () => {
    expect(classify(stale(29)).bucket).toBe('review-waiting-on-author');
  });

  it('goes quiet at 31 days, saying how long', () => {
    const result = classify(stale(31));
    expect(result.bucket).toBe('review-quiet');
    expect(result.receipts).toEqual(['no activity for 31 days']);
  });

  it('honours quietAfterDays', () => {
    expect(classify(stale(10), { ...cfg, quietAfterDays: 7 }).bucket).toBe('review-quiet');
    expect(classify(stale(40), { ...cfg, quietAfterDays: 60 }).bucket).not.toBe('review-quiet');
  });

  it('beats a draft', () => {
    expect(classify(stale(31, { isDraft: true })).bucket).toBe('review-quiet');
  });

  it('beats a footer that names the user', () => {
    const result = classify(stale(31, {
      reviews: [review({ author: ALICE, bodyText: footer(cfg.me), submittedAt: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-quiet');
  });
});

describe('classifyReviewing — approved', () => {
  const approval = review({ state: 'APPROVED', submittedAt: '2026-09-05T00:00:00Z' });

  it('stays approved when nothing new came from the author', () => {
    const result = classify(pr({ reviews: [approval] }));
    expect(result.bucket).toBe('review-approved');
    expect(result.receipts).toContain(`you approved; nothing new from ${ALICE} since`);
    expect(result.displayTime).toBe('2026-09-05T00:00:00Z');
    expect(result.afterApproval).toBe('clear');
  });

  it('stays approved after the author pushes', () => {
    const result = classify(pr({
      reviews: [approval],
      commits: [commit({ committedDate: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-approved');
  });

  it('marks an approval unread when the author comments afterwards', () => {
    const result = classify(pr({
      reviews: [approval],
      comments: [{ author: ALICE, createdAt: '2026-09-08T00:00:00Z', body: '' }],
    }));
    expectUnread(result, '2026-09-08T00:00:00Z');
  });

  it('marks an approval unread when the author replies in a review thread afterwards', () => {
    const result = classify(pr({
      reviews: [approval],
      threads: [thread({ startedBy: cfg.me, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expectUnread(result, '2026-09-08T00:00:00Z');
  });

  it('is not approved when the approval was dismissed', () => {
    const result = classify(pr({ reviews: [{ ...approval, state: 'DISMISSED' }] }));
    expect(result.bucket).not.toBe('review-approved');
  });

  // GitHub keeps an approval through later comment reviews, and Reviewable
  // posts every reply to a discussion as one.
  it('stays approved after a later comment review by the user', () => {
    const result = classify(pr({
      reviews: [approval, review({ id: 'r2', submittedAt: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-approved');
    expect(result.displayTime).toBe('2026-09-05T00:00:00Z');
  });

  it('ends the approval when the user later requests changes', () => {
    const result = classify(pr({
      reviews: [approval, review({
        id: 'r2', state: 'CHANGES_REQUESTED', submittedAt: '2026-09-06T00:00:00Z',
      })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.afterApproval).toBeNull();
  });

  it('stays approved when the user answered the author after approving', () => {
    const result = classify(pr({
      reviews: [approval, review({ id: 'r2', submittedAt: '2026-09-07T00:00:00Z' })],
      comments: [{ author: ALICE, createdAt: '2026-09-06T00:00:00Z', body: '' }],
    }));
    expect(result.bucket).toBe('review-approved');
  });

  it('marks an approval unread when the author replies to a later comment review', () => {
    const result = classify(pr({
      reviews: [approval, review({ id: 'r2', submittedAt: '2026-09-06T00:00:00Z' })],
      comments: [{ author: ALICE, createdAt: '2026-09-07T00:00:00Z', body: '' }],
    }));
    expectUnread(result, '2026-09-07T00:00:00Z');
  });

  it('marks an approval unread when the user\'s later reply was in another reviewer\'s thread', () => {
    const result = classify(pr({
      reviews: [approval],
      threads: [
        thread({ startedBy: cfg.me, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z' }),
        thread({ startedBy: 'bob', lastCommentAuthor: cfg.me, lastCommentAt: '2026-09-08T00:00:00Z' }),
      ],
    }));
    expectUnread(result, '2026-09-07T00:00:00Z');
  });

  it('stays approved when the author replies only in another reviewer\'s thread', () => {
    const result = classify(pr({
      reviews: [approval],
      threads: [thread({ startedBy: 'bob', lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-approved');
  });
});

describe('classifyReviewing — after an approval', () => {
  const APPROVED_AT = '2026-09-05T00:00:00Z';
  const approval = review({ id: 'a', state: 'APPROVED', submittedAt: APPROVED_AT });
  const approved = (over: Partial<PrInput> = {}) => pr({ ...over, reviews: [approval, ...(over.reviews ?? [])] });
  const request = (over: Partial<ReviewRequestInput>): ReviewRequestInput => ({
    at: '2026-09-07T00:00:00Z', actor: ALICE, reviewer: cfg.me, ...over,
  });
  const comment = (author: string, body: string, createdAt = '2026-09-07T00:00:00Z') =>
    ({ author, body, createdAt });
  const expectRequest = (result: Classification, receipts: string[], displayTime: string) => {
    expect(result.bucket).toBe('review-needs-you');
    expect(result.afterApproval).toBe('request');
    expect(result.receipts).toEqual(receipts);
    expect(result.displayTime).toBe(displayTime);
  };
  const QUESTION = `${ALICE} asked a question after your approval`;

  describe('signal 1: a review request', () => {
    it('needs you when someone asks for your review again', () => {
      const result = classify(approved({ reviewRequests: [request({})] }));
      expectRequest(result, [`${ALICE} asked for your review again`], '2026-09-07T00:00:00Z');
      expect(result.ageEvent).toBe(`${ALICE} asked for your review again`);
    });

    it.each([
      ['has no actor', request({ actor: null })],
      ['comes from a bot', request({ actor: 'devin-ai-integration' })],
      ['comes from the user', request({ actor: cfg.me })],
      ['predates the approval', request({ at: '2026-09-04T00:00:00Z' })],
      ['names someone else', request({ reviewer: 'bob' })],
    ])('ignores a request that %s', (_why, req) => {
      const result = classify(approved({ reviewRequests: [req] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });

    it('ignores a request that was withdrawn since', () => {
      const result = classify(approved({
        reviewRequests: [request({}), request({ at: '2026-09-07T00:01:00Z', removed: true })],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });

    it('needs you when a withdrawn request is made again', () => {
      const result = classify(approved({
        reviewRequests: [
          request({}), request({ at: '2026-09-07T00:01:00Z', removed: true }), request({ at: '2026-09-08T00:00:00Z' }),
        ],
      }));
      expectRequest(result, [`${ALICE} asked for your review again`], '2026-09-08T00:00:00Z');
    });
  });

  describe('signal 2: a question from the author', () => {
    it('needs you when the author asks a question in a comment', () => {
      const result = classify(approved({ comments: [comment(ALICE, 'Should I split this?')] }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
      expect(result.ageEvent).toBe(QUESTION);
    });

    it('needs you when the author asks a question in a review', () => {
      const result = classify(approved({
        reviews: [review({ id: 'q', author: ALICE, body: 'Should I split this?', submittedAt: '2026-09-07T00:00:00Z' })],
      }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
    });

    it('needs you when the author asks a question in a thread the user started', () => {
      const result = classify(approved({
        threads: [thread({
          lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z', lastCommentBody: 'Should I split this?',
        })],
      }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
    });

    it('needs you when the author asks in a thread whose opener is unknown', () => {
      const result = classify(approved({
        threads: [thread({
          startedBy: null, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z',
          lastCommentBody: 'Should I split this?',
        })],
      }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
    });

    it('needs you when someone else replies after the author\'s question in a thread', () => {
      const result = classify(approved({
        threads: [thread({
          lastCommentAuthor: 'bob', lastCommentAt: '2026-09-07T00:05:00Z', lastCommentBody: 'I think yes',
          recentComments: [
            { author: ALICE, createdAt: '2026-09-07T00:00:00Z', body: 'Should I also rename X?' },
            { author: 'bob', createdAt: '2026-09-07T00:05:00Z', body: 'I think yes' },
          ],
        })],
      }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
    });

    it('keeps the question when the user then comments only to a co-reviewer', () => {
      const result = classify(approved({
        comments: [
          comment(ALICE, 'Do you want a test for this?'),
          comment(cfg.me, '@bob agreed, ship it', '2026-09-07T00:30:00Z'),
        ],
      }));
      expectRequest(result, [QUESTION], '2026-09-07T00:00:00Z');
    });

    it('clears the question once the user answers the author', () => {
      const result = classify(approved({
        comments: [
          comment(ALICE, 'Do you want a test for this?'),
          comment(cfg.me, '@alice no need', '2026-09-07T00:30:00Z'),
        ],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });

    it('clears the question once the user replies in a thread with the author', () => {
      const result = classify(approved({
        comments: [comment(ALICE, 'Do you want a test for this?')],
        threads: [thread({ lastCommentAuthor: cfg.me, lastCommentAt: '2026-09-07T00:30:00Z', lastCommentBody: 'No' })],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });

    it('marks unread, not a request, when the only question is quoted', () => {
      const result = classify(approved({ comments: [comment(ALICE, '> did you mean this?\n\nDone.')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('unread');
    });

    it('ignores a question in a resolved thread', () => {
      const result = classify(approved({
        threads: [thread({
          isResolved: true, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z',
          lastCommentBody: 'Should I split this?',
        })],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).not.toBe('request');
    });
  });

  describe('signal 3: a thread the author opened', () => {
    const opened = (over: Partial<ThreadInput>) => thread({
      startedBy: ALICE, startedAt: '2026-09-07T00:00:00Z',
      lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z', lastCommentBody: 'Moved this.', ...over,
    });

    it('needs you when the author opens a review thread', () => {
      const result = classify(approved({ threads: [opened({})] }));
      expectRequest(result, [`${ALICE} opened a review thread`], '2026-09-07T00:00:00Z');
    });

    it('ignores a thread opened before the approval', () => {
      const result = classify(approved({ threads: [opened({ startedAt: '2026-09-04T00:00:00Z' })] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).not.toBe('request');
    });

    it('ignores a resolved thread', () => {
      const result = classify(approved({ threads: [opened({ isResolved: true })] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).not.toBe('request');
    });
  });

  describe('signal 4: a mention by someone else', () => {
    it('needs you when another person mentions the user', () => {
      const result = classify(approved({ comments: [comment('bob', '@jolierabideau can you re-check?')] }));
      expectRequest(result, ['bob mentioned you'], '2026-09-07T00:00:00Z');
      expect(result.receipts).not.toContain('bob asked a question after your approval');
    });

    it('does not count a mention by the author', () => {
      const result = classify(approved({ comments: [comment(ALICE, '@jolierabideau thanks for the review!')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('unread');
    });

    it('does not count a mention by a bot', () => {
      const result = classify(approved({ comments: [comment('devin-ai-integration', '@jolierabideau FYI')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });

    it('does not count a quoted mention', () => {
      const result = classify(approved({ comments: [comment('bob', '> @jolierabideau wrote this\n\nAgreed')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
    });
  });

  describe('signal 5: a Reviewable footer', () => {
    it('needs you when a footer after the approval names the user', () => {
      const result = classify(approved({
        reviews: [review({ id: 'f', author: ALICE, bodyText: footer(cfg.me), submittedAt: '2026-09-07T00:00:00Z' })],
      }));
      expectRequest(result, ['Reviewable is waiting on you'], '2026-09-07T00:00:00Z');
    });

    it('stays approved once a newer footer no longer names the user', () => {
      const result = classify(approved({
        reviews: [
          review({ id: 'f1', author: 'bob', bodyText: footer(`${cfg.me} and ${ALICE}`), submittedAt: '2026-09-07T00:00:00Z' }),
          review({ id: 'f2', author: ALICE, bodyText: footer('bob'), submittedAt: '2026-09-07T01:00:00Z' }),
        ],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).not.toBe('request');
    });

    it('stays approved when the footer names someone else', () => {
      const result = classify(approved({
        reviews: [review({ id: 'f', author: ALICE, bodyText: footer('bob'), submittedAt: '2026-09-07T00:00:00Z' })],
      }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('unread');
    });
  });

  it('gives every signal that fires its own receipt and shows the newest one\'s time', () => {
    const result = classify(approved({
      reviewRequests: [request({ at: '2026-09-06T00:00:00Z' })],
      comments: [comment(ALICE, 'Should I split this?', '2026-09-08T00:00:00Z')],
    }));
    expectRequest(result, [`${ALICE} asked for your review again`, QUESTION], '2026-09-08T00:00:00Z');
    expect(result.ageEvent).toBe(QUESTION);
  });

  it('stays clear when the author only pushed', () => {
    const result = classify(approved({ commits: [commit({ committedDate: '2026-09-08T00:00:00Z' })] }));
    expect(result.bucket).toBe('review-approved');
    expect(result.afterApproval).toBe('clear');
  });

  it('counts only activity strictly after the approval', () => {
    const result = classify(approved({ comments: [comment(ALICE, 'Should I split this?', APPROVED_AT)] }));
    expect(result.afterApproval).toBe('clear');
  });

  describe('Seen, still approved', () => {
    const SEEN_AT = '2026-09-08T00:00:00Z';
    const seen = (input: PrInput, seenAt = SEEN_AT) => classifyReviewing(input, cfg, NOW, { seenAt });

    it('clears a request the user has marked seen', () => {
      const result = seen(approved({ comments: [comment(ALICE, 'Should I split this?')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
      expect(result.receipts).toEqual(['you marked it seen; still approved']);
    });

    it('clears activity at exactly the seen time, compared as instants', () => {
      // The route stores milliseconds; GitHub sends whole seconds without them.
      const result = seen(
        approved({ comments: [comment(ALICE, 'Should I split this?', SEEN_AT)] }),
        '2026-09-08T00:00:00.000Z',
      );
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
      expect(result.receipts).toEqual(['you marked it seen; still approved']);
    });

    it('marks unread again on a reply after the seen time', () => {
      const result = seen(approved({ comments: [comment(ALICE, 'Done.', '2026-09-09T00:00:00Z')] }));
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('unread');
    });

    it('measures from a later re-approval instead of an older seen time', () => {
      const result = seen(approved({
        reviews: [review({ id: 'a2', state: 'APPROVED', submittedAt: '2026-09-08T00:00:00Z' })],
        reviewRequests: [request({ at: '2026-09-07T00:00:00Z' })],
      }), '2026-09-06T00:00:00Z');
      expect(result.bucket).toBe('review-approved');
      expect(result.afterApproval).toBe('clear');
      expect(result.receipts).toEqual([`you approved; nothing new from ${ALICE} since`]);
    });
  });

  it('lets a draft win over a request', () => {
    const result = classify(approved({ isDraft: true, reviewRequests: [request({})] }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.afterApproval).toBeNull();
  });

  it('lets going quiet win over a request', () => {
    const result = classify(approved({ updatedAt: daysAgo(31), reviewRequests: [request({})] }));
    expect(result.bucket).toBe('review-quiet');
    expect(result.afterApproval).toBeNull();
  });
});

describe('classifyReviewing — last activity', () => {
  it('needs you when the author pushed after the user last reviewed', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      commits: [commit({ committedDate: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts).toContain(`${ALICE} pushed after your last review`);
    expect(result.displayTime).toBe('2026-09-06T00:00:00Z');
  });

  it('needs you when the author replied in an issue comment', () => {
    const result = classify(pr({
      reviews: [review({})],
      comments: [{ author: ALICE, createdAt: '2026-09-06T00:00:00Z', body: '' }],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts).toContain(`${ALICE} replied after your last review`);
  });

  it('waits on the author when the user reviewed after the author acted', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      commits: [commit({ committedDate: '2026-09-01T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.receipts).toContain(`you reviewed after ${ALICE}'s last activity`);
    expect(result.displayTime).toBe('2026-09-05T00:00:00Z');
  });

  it('says commented when the user only left an issue comment', () => {
    const result = classify(pr({
      comments: [{ author: cfg.me, createdAt: '2026-09-05T00:00:00Z', body: '' }],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.receipts).toContain(`you commented after ${ALICE}'s last activity`);
  });

  it('counts the user being the last commenter of a thread', () => {
    const result = classify(pr({
      threads: [thread({ lastCommentAuthor: cfg.me, lastCommentAt: '2026-09-09T00:00:00Z' })],
      commits: [commit({ committedDate: '2026-09-06T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('treats equal timestamps as the user acting last', () => {
    const at = '2026-09-05T00:00:00Z';
    const result = classify(pr({
      reviews: [review({ submittedAt: at })],
      commits: [commit({ committedDate: at })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('ignores a bare merge of main by the author', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      commits: [commit({
        committedDate: '2026-09-08T00:00:00Z', parentCount: 2,
        messageHeadline: "Merge remote-tracking branch 'origin/main' into feature",
      })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('ignores bots', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' }), review({
        id: 'bot', author: 'devin-ai-integration', submittedAt: '2026-09-08T00:00:00Z',
      })],
      comments: [{ author: 'devin-ai-integration', createdAt: '2026-09-09T00:00:00Z', body: '' }],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('ignores the author replying in a thread another reviewer started', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      threads: [thread({ startedBy: 'bob', lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });

  it('still needs you after the user replies only in another reviewer\'s thread', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      threads: [
        thread({ lastCommentAuthor: ALICE, lastCommentAt: '2026-09-07T00:00:00Z' }),
        thread({ startedBy: 'bob', lastCommentAuthor: cfg.me, lastCommentAt: '2026-09-08T00:00:00Z' }),
      ],
    }));
    expect(result.bucket).toBe('review-needs-you');
  });

  it('needs you when the author replies in a thread the user started', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      threads: [thread({ lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
    expect(result.receipts).toContain(`${ALICE} replied after your last review`);
  });

  it('needs you when the author opens a thread of their own', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      threads: [thread({ startedBy: ALICE, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
  });

  it('counts a thread whose opener is unknown', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' })],
      threads: [thread({ startedBy: null, lastCommentAuthor: ALICE, lastCommentAt: '2026-09-08T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-needs-you');
  });

  it('ignores other reviewers', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-05T00:00:00Z' }), review({
        id: 'bob', author: 'bob', submittedAt: '2026-09-08T00:00:00Z',
      })],
      comments: [{ author: 'carol', createdAt: '2026-09-09T00:00:00Z', body: '' }],
      threads: [thread({ startedBy: 'bob', lastCommentAuthor: 'bob', lastCommentAt: '2026-09-10T00:00:00Z' })],
    }));
    expect(result.bucket).toBe('review-waiting-on-author');
  });
});

describe('classifyReviewing — no activity found', () => {
  it('says so plainly instead of claiming the user acted', () => {
    const result = classify(pr({ commits: [] }));
    expect(result.bucket).toBe('review-waiting-on-author');
    expect(result.receipts).toEqual([`no recent activity found from you or ${ALICE}`]);
    expect(result.displayTime).toBeNull();
  });
});

describe('classifyReviewing — shape', () => {
  it('never escalates and carries no verdict', () => {
    const result = classify(pr({ reviews: [review({})] }));
    expect(result.escalate).toBeNull();
    expect(result.escalateReviewId).toBeNull();
    expect(result.verdict).toBeNull();
  });
});

describe('lastActivityOf', () => {
  it('counts thread replies only when asked to', () => {
    const input = pr({
      threads: [thread({ lastCommentAuthor: cfg.me, lastCommentAt: '2026-09-09T00:00:00Z' })],
    });
    expect(lastActivityOf(input, cfg.me, { commits: false, threads: false })).toBeNull();
    expect(lastActivityOf(input, cfg.me, { commits: false, threads: true })?.at)
      .toBe('2026-09-09T00:00:00Z');
  });

  it('skips pending reviews, which have no submission time', () => {
    expect(lastActivityOf(
      pr({ reviews: [review({ state: 'PENDING' })] }), cfg.me, { commits: false, threads: false },
    )).toBeNull();
  });
});
