import type { CheckContext, Config, PrInput } from '../types.js';
import { clearTokenCache, getToken } from './token.js';
import { LIST_QUERY } from './query.js';
import { prKey, repoFromUrl } from '../pr-key.js';

interface GqlNode { [key: string]: any }

export function mapPullRequest(node: GqlNode): PrInput {
  return {
    repo: repoFromUrl(node.url),
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login ?? 'unknown',
    updatedAt: node.updatedAt ?? '',
    isDraft: node.isDraft,
    headOid: node.headRefOid,
    baseRef: node.baseRefName ?? 'main',
    mergeable: node.mergeable,
    mergeStateStatus: node.mergeStateStatus,
    reviews: (node.reviews?.nodes ?? []).map((r: GqlNode) => ({
      id: r.id,
      author: r.author?.login ?? 'unknown',
      state: r.state,
      submittedAt: r.submittedAt,
      bodyText: r.bodyText ?? '',
      lastEditedAt: r.lastEditedAt ?? null,
    })),
    comments: (node.comments?.nodes ?? []).map((c: GqlNode) => ({
      author: c.author?.login ?? 'unknown',
      createdAt: c.createdAt,
    })),
    commits: (node.commits?.nodes ?? []).map(({ commit }: GqlNode) => ({
      oid: commit.oid,
      committedDate: commit.committedDate,
      authorLogin: commit.author?.user?.login ?? null,
      authorEmail: commit.author?.email ?? null,
      messageHeadline: commit.messageHeadline,
      parentCount: commit.parents?.totalCount ?? 1,
    })),
    threads: (node.reviewThreads?.nodes ?? [])
      .map((t: GqlNode) => {
        const last = t.comments?.nodes?.[0];
        return last
          ? {
              isResolved: t.isResolved,
              startedBy: t.opener?.nodes?.[0]?.author?.login ?? null,
              lastCommentAuthor: last.author?.login ?? 'unknown',
              lastCommentAt: last.createdAt,
            }
          : null;
      })
      .filter((t: unknown): t is NonNullable<typeof t> => t !== null),
    checks: mapChecks(node),
  };
}

function mapChecks(node: GqlNode): CheckContext[] {
  const contexts =
    node.statusCheckRollup?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  return contexts.map((c: GqlNode) =>
    c.name !== undefined
      ? { name: c.name, status: c.status, conclusion: c.conclusion ?? null }
      : mapStatusContext(c),
  );
}

function mapStatusContext(c: GqlNode): CheckContext {
  const name = c.context;
  switch (c.state) {
    case 'PENDING':
    case 'EXPECTED':
      return { name, status: 'IN_PROGRESS', conclusion: null };
    case 'FAILURE':
    case 'ERROR':
      return { name, status: 'COMPLETED', conclusion: 'FAILURE' };
    case 'SUCCESS':
      return { name, status: 'COMPLETED', conclusion: 'SUCCESS' };
    default:
      return { name, status: 'COMPLETED', conclusion: null };
  }
}

/** Org terms first, then repo terms: `org:a org:b repo:c/d`. */
export const searchScope = (cfg: Config): string => [
  ...(cfg.orgs ?? []).map((org) => `org:${org}`),
  ...(cfg.repos ?? []).map((repo) => `repo:${repo}`),
].join(' ');

/** The most PRs one search returns, as `first:` in LIST_QUERY. */
export const SEARCH_CAP = 50;

const capped = new WeakSet<PrInput[]>();

/**
 * Whether a search came back full and so was probably cut off. Decided from
 * the raw nodes, since unreadable PRs are dropped from the list itself.
 */
export const hitSearchCap = (prs: PrInput[]): boolean => capped.has(prs);

/** Each search returns at most 50 PRs, so ask for the most recently updated ones. */
async function searchPrs(q: string): Promise<PrInput[]> {
  const data = await graphql<{ search: { nodes: GqlNode[] } }>(
    LIST_QUERY, { q: `${q} sort:updated-desc` },
  );
  // A PR the token may not read comes back as a null node.
  const prs = data.search.nodes
    .filter((n) => n !== null && n.number !== undefined)
    .map(mapPullRequest);
  if (data.search.nodes.length >= SEARCH_CAP) capped.add(prs);
  return prs;
}

export function fetchOpenPrs(cfg: Config): Promise<PrInput[]> {
  return searchPrs(`${searchScope(cfg)} is:pr is:open author:${cfg.me}`);
}

/**
 * Open PRs by other people that `me` has reviewed or commented on. GitHub has
 * no single qualifier for "reviewed or commented", so two searches run
 * concurrently and their results are merged by PR identity. If either search
 * fails the whole fetch fails, rather than returning a partial list.
 */
export async function fetchReviewingPrs(cfg: Config): Promise<PrInput[]> {
  const base = `${searchScope(cfg)} is:pr is:open -author:${cfg.me}`;
  const [reviewed, commented] = await Promise.all([
    searchPrs(`${base} reviewed-by:${cfg.me}`),
    searchPrs(`${base} commenter:${cfg.me}`),
  ]);
  const byKey = new Map<string, PrInput>();
  for (const pr of [...reviewed, ...commented]) {
    const key = prKey(pr.repo, pr.number);
    if (!byKey.has(key)) byKey.set(key, pr);
  }
  return [...byKey.values()];
}

async function graphql<T>(
  query: string,
  variables: Record<string, unknown>,
  retried = false,
): Promise<T> {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${getToken()}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (response.status === 401 && !retried) {
    clearTokenCache();
    return graphql<T>(query, variables, true);
  }
  if (!response.ok) {
    throw new Error(`GitHub returned ${response.status} ${response.statusText}`);
  }

  const body = (await response.json()) as { data?: T | null; errors?: { message: string }[] };
  const errors = body.errors?.map((e) => e.message).join('; ');
  // An error that empties a root field fails the query; one that only nulls
  // some nodes (a repo the token is not SSO-authorized for, say) is partial,
  // and the rest of the data is still good.
  const rootMissing = !body.data || Object.values(body.data).some((v) => v === null);
  if (errors && rootMissing) throw new Error(errors);
  if (!body.data) throw new Error('GitHub returned no data.');
  if (errors) console.warn(`GitHub returned partial data: ${errors}`);
  return body.data;
}
