import { describe, expect, it } from 'vitest';
import { classify } from '../src/rules/classify.js';
import type { Config, LocalState, PrInput, ReviewInput } from '../src/types.js';

const cfg: Config = {
  orgs: ['paranext'],
  me: 'jolierabideau', botLogins: ['devin-ai-integration'],
  pollIntervalMs: 180000, staleAfterHours: 48,
};
const NOW = new Date('2026-09-11T12:00:00Z');
const none: LocalState = { discordPostedAt: null };

const pr = (over: Partial<PrInput>): PrInput => ({
  repo: 'paranext/paranext-core', number: 1, title: 't', url: 'u', author: 'jolierabideau', updatedAt: '2026-09-10T00:00:00Z', isDraft: false, headOid: 'abc', baseRef: 'main',
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  reviews: [], comments: [],
  commits: [{
    oid: 'abc', committedDate: '2026-09-01T00:00:00Z',
    authorLogin: 'jolierabideau', authorEmail: null,
    messageHeadline: 'PT-1: real work', parentCount: 1,
  }],
  threads: [], reviewRequests: [], checks: [], ...over,
});

const review = (over: Partial<ReviewInput>): ReviewInput => ({
  id: 'r1', author: 'katherinejensen00', state: 'COMMENTED',
  submittedAt: '2026-09-05T00:00:00Z', body: '', bodyText: '', lastEditedAt: null, ...over,
});

const bucketOf = (input: PrInput, local = none) =>
  classify(input, local, cfg, NOW).bucket;

describe('classify — drafts', () => {
  it('puts an unreviewed draft in draft even when conflicting', () => {
    expect(bucketOf(pr({
      isDraft: true, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY',
    }))).toBe('draft');
  });

  it('puts an unreviewed draft in draft even when CI is red', () => {
    expect(bucketOf(pr({
      isDraft: true, checks: [{ name: 'Test', status: 'COMPLETED', conclusion: 'FAILURE' }],
    }))).toBe('draft');
  });

  // The "Mark as posted to Discord" button renders on draft cards; before this it
  // stamped the store and changed nothing on screen.
  it('lets a draft you have posted for review reach asked-no-looks', () => {
    expect(bucketOf(pr({ isDraft: true }), { discordPostedAt: '2026-09-11T09:00:00Z' }))
      .toBe('asked-no-looks');
  });

  it('keeps a posted draft out of the mechanical bucket', () => {
    expect(bucketOf(
      pr({ isDraft: true, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }),
      { discordPostedAt: '2026-09-11T09:00:00Z' },
    )).toBe('asked-no-looks');
  });

  // Drafts are excluded from buckets 1-4 only while nobody has reviewed them.
  it('blocks a reviewed draft mechanically and says why', () => {
    const result = classify(pr({
      isDraft: true, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY',
      checks: [{ name: 'Test', status: 'COMPLETED', conclusion: 'FAILURE' }],
      reviews: [review({
        state: 'CHANGES_REQUESTED', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on jolierabideau).',
      })],
    }), none, cfg, NOW);
    expect(result.bucket).toBe('blocked-mechanically');
    expect(result.receipts.join(' ')).toMatch(/merge conflicts/i);
  });

  it('lets a reviewed draft be classified normally', () => {
    expect(bucketOf(pr({
      isDraft: true,
      reviews: [review({
        state: 'CHANGES_REQUESTED', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on jolierabideau).',
      })],
    }))).toBe('needs-your-response');
  });
});

describe('classify — mechanical blocks', () => {
  it('puts a conflicting non-draft first', () => {
    expect(bucketOf(pr({ mergeStateStatus: 'DIRTY' }))).toBe('blocked-mechanically');
  });

  it('adds no conflict receipt off ready-to-merge while mergeability is being computed', () => {
    const result = classify(pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), none, cfg, NOW);
    expect(result.receipts.join(' ')).not.toMatch(/conflict/i);
  });

  it('still blocks on a failing check while mergeability is unknown', () => {
    expect(bucketOf(pr({
      mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN',
      checks: [{ name: 'Test', status: 'COMPLETED', conclusion: 'FAILURE' }],
    }))).toBe('blocked-mechanically');
  });

  it('puts a failing check first', () => {
    expect(bucketOf(pr({
      checks: [{ name: 'Test', status: 'COMPLETED', conclusion: 'FAILURE' }],
    }))).toBe('blocked-mechanically');
  });

  it('does not block on cancelled-only checks', () => {
    expect(bucketOf(pr({
      checks: [
        { name: 'a', status: 'COMPLETED', conclusion: 'CANCELLED' },
        { name: 'b', status: 'COMPLETED', conclusion: 'SUCCESS' },
      ],
    }))).not.toBe('blocked-mechanically');
  });
});

describe('classify — court from the footer', () => {
  it('waiting on me means my court', () => {
    expect(bucketOf(pr({
      reviews: [review({
        submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on jolierabideau).',
      })],
    }))).toBe('needs-your-response');
  });

  // PR #2635: the user replies through Reviewable without pushing.
  it('the user own review footer can hand the ball back', () => {
    expect(bucketOf(pr({
      reviews: [
        review({ id: 'r1', submittedAt: '2026-09-08T00:00:00Z',
          bodyText: 'Reviewable status: all files reviewed, 3 unresolved discussions (waiting on jolierabideau).' }),
        review({ id: 'r2', author: 'jolierabideau', submittedAt: '2026-09-09T00:00:00Z',
          bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on katherinejensen00).' }),
      ],
    }))).toBe('waiting-on-reviewer');
  });

  // PR #2687.
  it('a footer naming both people lands in my court', () => {
    expect(bucketOf(pr({
      reviews: [review({
        submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: 18 of 28 files reviewed, 2 unresolved discussions (waiting on jolierabideau and katherinejensen00).',
      })],
    }))).toBe('needs-your-response');
  });

  it('a footer naming me last after an Oxford comma is my court', () => {
    expect(bucketOf(pr({
      reviews: [review({
        submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 2 unresolved discussions (waiting on katherinejensen00, merchako, and jolierabideau).',
      })],
    }))).toBe('needs-your-response');
  });

  // PR #2338: resolved discussions still waiting on a reviewer.
  it('resolved discussions still waiting on a reviewer is their court', () => {
    expect(bucketOf(pr({
      reviews: [review({
        author: 'jolierabideau', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: 0 of 1 files reviewed, all discussions resolved (waiting on irahopkinson).',
      })],
    }))).toBe('waiting-on-reviewer');
  });

  // Regression: a bot's footerless review must not eclipse a human's footer.
  it('a bot review after a human footer does not discard the footer', () => {
    expect(bucketOf(pr({
      reviews: [
        review({
          id: 'h', author: 'katherinejensen00', submittedAt: '2026-09-08T00:00:00Z',
          bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on katherinejensen00).',
        }),
        review({
          id: 'bot', author: 'devin-ai-integration', submittedAt: '2026-09-09T00:00:00Z',
          bodyText: 'Automated note.',
        }),
      ],
    }))).toBe('waiting-on-reviewer');
  });

  it('a stale footer yields to later activity', () => {
    expect(bucketOf(pr({
      reviews: [review({
        submittedAt: '2026-09-05T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on jolierabideau).',
      })],
      commits: [{
        oid: 'z', committedDate: '2026-09-10T00:00:00Z',
        authorLogin: 'jolierabideau', authorEmail: null,
        messageHeadline: 'PT-1: address review', parentCount: 1,
      }],
    }))).toBe('waiting-on-reviewer');
  });
});

describe('classify — approvals', () => {
  const complete = 'Reviewable status:  complete! all files reviewed, all discussions resolved.';

  it('warns on a ready-to-merge card that conflicts are not checked yet', () => {
    const result = classify(pr({
      mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN',
      reviews: [review({ state: 'APPROVED', submittedAt: '2026-09-09T00:00:00Z', bodyText: complete })],
    }), none, cfg, NOW);
    expect(result.bucket).toBe('ready-to-merge');
    expect(result.receipts).toContain('merge conflicts not checked yet');
  });

  it('times an approval from the approving review', () => {
    const result = classify(pr({
      reviews: [review({ state: 'APPROVED', submittedAt: '2026-09-09T00:00:00Z', bodyText: complete })],
    }), none, cfg, NOW);
    expect(result.displayTime).toBe('2026-09-09T00:00:00Z');
    expect(result.ageEvent).toBe('the approving review');
  });

  it('does not credit an approval when the footer alone says ready', () => {
    const result = classify(pr({
      reviews: [review({ state: 'COMMENTED', submittedAt: '2026-09-09T00:00:00Z', bodyText: complete })],
    }), none, cfg, NOW);
    expect(result.bucket).toBe('ready-to-merge');
    expect(result.ageEvent).toBe("the reviewer's latest activity");
  });

  it('a complete! approval is ready to merge', () => {
    expect(bucketOf(pr({
      reviews: [review({
        state: 'APPROVED', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status:  complete! all files reviewed, all discussions resolved.',
      })],
    }))).toBe('ready-to-merge');
  });

  // PR #2720 — approved with Reviewable's own summary thread, merged 2 min later.
  it('an approval with 1 unresolved waiting on me is still ready to merge', () => {
    expect(bucketOf(pr({
      reviews: [review({
        state: 'APPROVED', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Reviewable status: all files reviewed, 1 unresolved discussion (waiting on jolierabideau).',
      })],
    }))).toBe('ready-to-merge');
  });

  it('an approval whose body mentions a blocker escalates', () => {
    const result = classify(pr({
      reviews: [review({
        state: 'APPROVED', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Just one blocker introduced by my tour changes. Reviewable status:  complete! all files reviewed, all discussions resolved.',
      })],
    }), none, cfg, NOW);
    expect(result.escalate).toBe('approved-with-blocking-language');
  });

  // PR #2664 live: approved, head commit is a bare merge of main.
  it('a bare merge of main after approval does not steal ready-to-merge', () => {
    expect(bucketOf(pr({
      mergeStateStatus: 'BLOCKED',
      reviews: [review({
        state: 'APPROVED', submittedAt: '2026-09-10T15:16:13Z',
        bodyText: 'Reviewable status:  complete! all files reviewed, all discussions resolved.',
      })],
      commits: [{
        oid: 'm', committedDate: '2026-09-10T21:08:52Z',
        authorLogin: 'jolierabideau', authorEmail: null,
        messageHeadline: "Merge remote-tracking branch 'origin/main' into localization-keyboard-catalog",
        parentCount: 2,
      }],
    }))).toBe('ready-to-merge');
  });
});

describe('classify — escalation and unreviewed PRs', () => {
  it('a COMMENTED review with no footer escalates', () => {
    const result = classify(pr({
      reviews: [review({ submittedAt: '2026-09-09T00:00:00Z', bodyText: 'Looks reasonable to me.' })],
    }), none, cfg, NOW);
    expect(result.escalate).toBe('commented-no-footer');
  });

  it('a bot COMMENTED review does not escalate', () => {
    const result = classify(pr({
      reviews: [review({
        author: 'devin-ai-integration', submittedAt: '2026-09-09T00:00:00Z',
        bodyText: 'Automated note.',
      })],
    }), none, cfg, NOW);
    expect(result.escalate).toBeNull();
  });

  it('an unreviewed PR with no Discord stamp is not-asked', () => {
    expect(bucketOf(pr({}))).toBe('not-asked');
  });

  it('an unreviewed PR with a Discord stamp is asked-no-looks', () => {
    expect(bucketOf(pr({}), { discordPostedAt: '2026-09-11T09:00:00Z' }))
      .toBe('asked-no-looks');
  });

  it('flags staleness past the threshold in the receipts', () => {
    const result = classify(pr({}), { discordPostedAt: '2026-09-08T09:00:00Z' }, cfg, NOW);
    expect(result.bucket).toBe('asked-no-looks');
    expect(result.receipts.join(' ')).toMatch(/stale/i);
  });
});
