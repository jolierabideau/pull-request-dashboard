import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchOpenPrs, fetchReviewingPrs, hitSearchCap, mapPullRequest,
} from '../src/github/client.js';
import type { Config } from '../src/types.js';
import { checkDot } from '../src/rules/checks.js';

const baseNode = {
  number: 1,
  title: 't',
  url: 'https://github.com/paranext/paranext-core/pull/1',
  isDraft: false,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviews: { nodes: [] },
  comments: { nodes: [] },
  reviewThreads: { nodes: [] },
  commits: { nodes: [] },
  headRefOid: 'abc123',
};

const nodeWithStatusContext = (state: string) => ({
  ...baseNode,
  statusCheckRollup: {
    nodes: [
      {
        commit: {
          statusCheckRollup: {
            contexts: {
              nodes: [{ context: 'ci/some-status', state }],
            },
          },
        },
      },
    ],
  },
});

describe('mapPullRequest — StatusContext mapping', () => {
  it('maps a PENDING StatusContext to IN_PROGRESS so checkDot reports pending', () => {
    const pr = mapPullRequest(nodeWithStatusContext('PENDING'));
    expect(pr.checks).toEqual([
      { name: 'ci/some-status', status: 'IN_PROGRESS', conclusion: null },
    ]);
    expect(checkDot(pr.checks)).toBe('pending');
  });

  it('maps an EXPECTED StatusContext to IN_PROGRESS so checkDot reports pending', () => {
    const pr = mapPullRequest(nodeWithStatusContext('EXPECTED'));
    expect(pr.checks).toEqual([
      { name: 'ci/some-status', status: 'IN_PROGRESS', conclusion: null },
    ]);
    expect(checkDot(pr.checks)).toBe('pending');
  });

  it('maps a FAILURE StatusContext to a completed FAILURE so checkDot reports fail', () => {
    const pr = mapPullRequest(nodeWithStatusContext('FAILURE'));
    expect(pr.checks).toEqual([
      { name: 'ci/some-status', status: 'COMPLETED', conclusion: 'FAILURE' },
    ]);
    expect(checkDot(pr.checks)).toBe('fail');
  });

  it('maps an ERROR StatusContext to a completed FAILURE so checkDot reports fail', () => {
    const pr = mapPullRequest(nodeWithStatusContext('ERROR'));
    expect(pr.checks).toEqual([
      { name: 'ci/some-status', status: 'COMPLETED', conclusion: 'FAILURE' },
    ]);
    expect(checkDot(pr.checks)).toBe('fail');
  });

  it('maps a SUCCESS StatusContext to a completed SUCCESS so checkDot reports pass', () => {
    const pr = mapPullRequest(nodeWithStatusContext('SUCCESS'));
    expect(pr.checks).toEqual([
      { name: 'ci/some-status', status: 'COMPLETED', conclusion: 'SUCCESS' },
    ]);
    expect(checkDot(pr.checks)).toBe('pass');
  });

  it('leaves the CheckRun branch untouched', () => {
    const node = {
      ...baseNode,
      statusCheckRollup: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                contexts: {
                  nodes: [{ name: 'build', status: 'IN_PROGRESS', conclusion: null }],
                },
              },
            },
          },
        ],
      },
    };
    const pr = mapPullRequest(node);
    expect(pr.checks).toEqual([
      { name: 'build', status: 'IN_PROGRESS', conclusion: null },
    ]);
  });
});

describe('mapPullRequest — repo identity', () => {
  it('derives the repo from the PR url', () => {
    const pr = mapPullRequest({
      ...baseNode, url: 'https://github.com/paranext/paratext-10-studio/pull/202',
    });
    expect(pr.repo).toBe('paranext/paratext-10-studio');
  });

  it('throws when the url does not name a repo', () => {
    expect(() => mapPullRequest({ ...baseNode, url: 'u' })).toThrow(/which repo/);
  });
});

describe('mapPullRequest — author and update time', () => {
  it('maps the author login and updatedAt', () => {
    const pr = mapPullRequest({
      ...baseNode, author: { login: 'alice' }, updatedAt: '2026-09-01T00:00:00Z',
    });
    expect(pr.author).toBe('alice');
    expect(pr.updatedAt).toBe('2026-09-01T00:00:00Z');
  });

  it('defaults a missing author to unknown', () => {
    expect(mapPullRequest({ ...baseNode, author: null }).author).toBe('unknown');
  });
});

describe('mapPullRequest — review threads', () => {
  const threadNode = (opener: unknown) => ({
    ...baseNode,
    reviewThreads: { nodes: [{
      isResolved: false,
      opener,
      comments: { nodes: [{ createdAt: '2026-09-08T00:00:00Z', author: { login: 'alice' } }] },
    }] },
  });

  it('maps who started the thread and who spoke last', () => {
    const pr = mapPullRequest(threadNode({ nodes: [{ author: { login: 'bob' } }] }));
    expect(pr.threads).toEqual([{
      isResolved: false, startedBy: 'bob', startedAt: null, lastCommentBody: '',
      lastCommentAuthor: 'alice', lastCommentAt: '2026-09-08T00:00:00Z',
      recentComments: [{ author: 'alice', createdAt: '2026-09-08T00:00:00Z', body: '' }],
    }]);
  });

  it('leaves the opener unknown when it is missing', () => {
    expect(mapPullRequest(threadNode(undefined)).threads[0]?.startedBy).toBeNull();
  });

  it('keeps the recent comments and takes the newest as the last', () => {
    const pr = mapPullRequest({
      ...baseNode,
      reviewThreads: { nodes: [{
        isResolved: false,
        opener: { nodes: [{ createdAt: 'T1', author: { login: 'alice' } }] },
        comments: { nodes: [
          { createdAt: 'T1', body: 'Q?', author: { login: 'alice' } },
          { createdAt: 'T2', body: 'Yes', author: { login: 'bob' } },
        ] },
      }] },
    });
    expect(pr.threads[0]).toMatchObject({
      lastCommentAuthor: 'bob', lastCommentAt: 'T2', lastCommentBody: 'Yes',
      recentComments: [
        { author: 'alice', createdAt: 'T1', body: 'Q?' },
        { author: 'bob', createdAt: 'T2', body: 'Yes' },
      ],
    });
  });

  it('dates a drafted comment by when it was published', () => {
    const pr = mapPullRequest({
      ...baseNode,
      reviewThreads: { nodes: [{
        isResolved: false,
        opener: { nodes: [{ createdAt: 'T1', publishedAt: 'T3', author: { login: 'alice' } }] },
        comments: { nodes: [{ createdAt: 'T1', publishedAt: 'T3', body: 'B', author: { login: 'alice' } }] },
      }] },
    });
    expect(pr.threads[0]).toMatchObject({ startedAt: 'T3', lastCommentAt: 'T3' });
  });
});

describe('fetchReviewingPrs', () => {
  const cfg: Config = {
    orgs: ['paranext'],
    me: 'jolierabideau', botLogins: [], pollIntervalMs: 180000, staleAfterHours: 48,
  };

  const node = (repo: string, number: number) => ({
    ...baseNode, number, url: `https://github.com/${repo}/pull/${number}`,
  });

  /** Answers each search by its query text and records every query asked. */
  const stubSearch = (answers: Record<string, unknown[]>) => {
    const queries: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { q } = (JSON.parse(init.body) as { variables: { q: string } }).variables;
      queries.push(q);
      const key = Object.keys(answers).find((k) => q.includes(k));
      return new Response(
        JSON.stringify({ data: { search: { nodes: answers[key ?? ''] ?? [] } } }),
        { status: 200 },
      );
    }));
    return queries;
  };

  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('searches reviewed-by and commenter, excluding the user own PRs', async () => {
    const queries = stubSearch({});
    await fetchReviewingPrs(cfg);
    expect(queries.sort()).toEqual([
      'org:paranext is:pr is:open -author:jolierabideau commenter:jolierabideau sort:updated-desc',
      'org:paranext is:pr is:open -author:jolierabideau reviewed-by:jolierabideau sort:updated-desc',
    ]);
  });

  it('fails when one of the two searches fails', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response('boom', { status: 500, statusText: 'Server Error' })
        : new Response(JSON.stringify({ data: { search: { nodes: [] } } }), { status: 200 });
    }));
    await expect(fetchReviewingPrs(cfg)).rejects.toThrow(/500/);
  });

  // A token not SSO-authorized for one repo gets that repo's PRs back as null
  // nodes, with an error naming them, alongside everything it can read.
  it('keeps the readable PRs when GitHub reports a partial error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { search: { nodes: [node('paranext/paranext-core', 1), null] } },
      errors: [{
        message: 'Resource protected by organization SAML enforcement.',
        path: ['search', 'nodes', 1],
      }],
    }), { status: 200 })));
    const prs = await fetchReviewingPrs(cfg);
    expect(prs.map((p) => p.number)).toEqual([1]);
    expect(prs.partial).toMatch(/1 PR could not be read.*SAML/);
  });

  it('marks nothing partial when every PR was readable', async () => {
    stubSearch({ 'reviewed-by:': [node('paranext/paranext-core', 1)] });
    expect((await fetchReviewingPrs(cfg)).partial).toBeUndefined();
  });

  // An error inside a PR nulls only part of it: mapping it anyway would drop
  // the user's approval, say, and misfile the PR.
  it('fails when an error nulls a field inside a PR', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { search: { nodes: [{ ...node('paranext/paranext-core', 1), reviews: null }] } },
      errors: [{ message: 'Timeout on reviews', path: ['search', 'nodes', 0, 'reviews'] }],
    }), { status: 200 })));
    await expect(fetchReviewingPrs(cfg)).rejects.toThrow('Timeout on reviews');
  });

  it('fails when an error has no path to a null PR', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { search: { nodes: [node('paranext/paranext-core', 1)] } },
      errors: [{ message: 'Something odd' }],
    }), { status: 200 })));
    await expect(fetchReviewingPrs(cfg)).rejects.toThrow('Something odd');
  });

  it('reports a search that came back full as capped, even with unreadable PRs dropped', async () => {
    const nodes = [
      ...Array.from({ length: 49 }, (_, i) => node('paranext/paranext-core', i + 1)), null,
    ];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { search: { nodes } },
      errors: [{
        message: 'Resource protected by organization SAML enforcement.',
        path: ['search', 'nodes', 49],
      }],
    }), { status: 200 })));
    const prs = await fetchOpenPrs(cfg);
    expect(prs).toHaveLength(49);
    expect(hitSearchCap(prs)).toBe(true);
  });

  it('does not report a short search as capped', async () => {
    stubSearch({ 'is:pr': [node('paranext/paranext-core', 1)] });
    expect(hitSearchCap(await fetchOpenPrs(cfg))).toBe(false);
  });

  it('fails when the error leaves the search itself empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { search: null }, errors: [{ message: 'Something went wrong' }],
    }), { status: 200 })));
    await expect(fetchReviewingPrs(cfg)).rejects.toThrow('Something went wrong');
  });

  const reviewingQueries = async (config: Config): Promise<string[]> => {
    const queries = stubSearch({});
    await fetchReviewingPrs(config);
    return queries;
  };

  it('scopes the reviewing searches to every configured org', async () => {
    const queries = await reviewingQueries({ ...cfg, orgs: ['paranext', 'sillsdev'] });
    expect(queries.every((q) => q.startsWith('org:paranext org:sillsdev is:pr is:open -author:'))).toBe(true);
  });

  it('merges both searches and drops PRs found by both', async () => {
    stubSearch({
      'reviewed-by:jolierabideau': [node('paranext/paranext-core', 1), node('paranext/paranext-core', 2)],
      'commenter:jolierabideau': [node('paranext/paranext-core', 2), node('paranext/paratext-10-studio', 2)],
    });
    const prs = await fetchReviewingPrs(cfg);
    expect(prs.map((p) => `${p.repo}#${p.number}`).sort()).toEqual([
      'paranext/paranext-core#1', 'paranext/paranext-core#2', 'paranext/paratext-10-studio#2',
    ]);
  });
});

describe('fetchOpenPrs — search scope', () => {
  const cfg: Config = {
    orgs: ['paranext'],
    me: 'jolierabideau', botLogins: [], pollIntervalMs: 180000, staleAfterHours: 48,
  };

  const searchedQuery = async (config: Config): Promise<string> => {
    const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => new Response(
      JSON.stringify({ data: { search: { nodes: [] } } }), { status: 200 },
    ));
    vi.stubGlobal('fetch', fetchMock);
    await fetchOpenPrs(config);
    const init = fetchMock.mock.calls[0]?.[1];
    return (JSON.parse(init?.body ?? '{}') as { variables: { q: string } }).variables.q;
  };

  afterEach(() => { vi.unstubAllGlobals(); });

  it('searches every configured org in one query', async () => {
    expect(await searchedQuery({ ...cfg, orgs: ['paranext', 'sillsdev'] }))
      .toBe('org:paranext org:sillsdev is:pr is:open author:jolierabideau sort:updated-desc');
  });
  it('searches a single repo when only repos is set', async () => {
    const { orgs: _drop, ...rest } = cfg;
    expect(await searchedQuery({ ...rest, repos: ['paranext/paranext-core'] }))
      .toBe('repo:paranext/paranext-core is:pr is:open author:jolierabideau sort:updated-desc');
  });
  it('mixes orgs and repos in one query', async () => {
    expect(await searchedQuery({ ...cfg, orgs: ['paranext'], repos: ['sillsdev/fieldworks'] }))
      .toBe('org:paranext repo:sillsdev/fieldworks is:pr is:open author:jolierabideau sort:updated-desc');
  });
});

describe('mapPullRequest — bodies and review requests', () => {
  it('maps a comment body, defaulting a missing one to empty', () => {
    const pr = mapPullRequest({
      ...baseNode,
      comments: { nodes: [
        { createdAt: 'T', body: 'hi?', author: { login: 'a' } },
        { createdAt: 'T', author: { login: 'a' } },
      ] },
    });
    expect(pr.comments).toEqual([
      { author: 'a', createdAt: 'T', body: 'hi?' },
      { author: 'a', createdAt: 'T', body: '' },
    ]);
  });

  it('maps a review body', () => {
    const pr = mapPullRequest({
      ...baseNode,
      reviews: { nodes: [{
        id: 'r', state: 'APPROVED', submittedAt: 'T', body: '**LGTM**',
        bodyText: 'LGTM', author: { login: 'a' },
      }] },
    });
    expect(pr.reviews[0]!.body).toBe('**LGTM**');
  });

  it('maps a thread start time and last comment body', () => {
    const pr = mapPullRequest({
      ...baseNode,
      reviewThreads: { nodes: [
        {
          isResolved: false,
          opener: { nodes: [{ createdAt: 'T1', author: { login: 'a' } }] },
          comments: { nodes: [{ createdAt: 'T2', body: 'B', author: { login: 'b' } }] },
        },
        {
          isResolved: false,
          comments: { nodes: [{ createdAt: 'T2', body: 'B', author: { login: 'b' } }] },
        },
      ] },
    });
    expect(pr.threads[0]).toMatchObject({ startedAt: 'T1', lastCommentBody: 'B' });
    expect(pr.threads[1]!.startedAt).toBeNull();
  });

  it('maps user review requests and drops team requests', () => {
    const pr = mapPullRequest({
      ...baseNode,
      timelineItems: { nodes: [
        { createdAt: 'T', actor: { login: 'alice' }, requestedReviewer: { login: 'me' } },
        { createdAt: 'T', actor: null, requestedReviewer: { login: 'me' } },
        { createdAt: 'T', actor: { login: 'alice' }, requestedReviewer: {} },
      ] },
    });
    expect(pr.reviewRequests).toEqual([
      { at: 'T', actor: 'alice', reviewer: 'me' },
      { at: 'T', actor: null, reviewer: 'me' },
    ]);
  });

  it('marks a withdrawn review request as removed', () => {
    const pr = mapPullRequest({
      ...baseNode,
      timelineItems: { nodes: [
        { __typename: 'ReviewRequestRemovedEvent', createdAt: 'T', actor: { login: 'alice' }, requestedReviewer: { login: 'me' } },
      ] },
    });
    expect(pr.reviewRequests).toEqual([{ at: 'T', actor: 'alice', reviewer: 'me', removed: true }]);
  });

  it('defaults missing timeline items to no review requests', () => {
    expect(mapPullRequest(baseNode).reviewRequests).toEqual([]);
  });
});
