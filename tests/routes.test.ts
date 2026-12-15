import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { openStore, type Store } from '../src/store/db.js';
import { registerRoutes } from '../src/server/routes.js';
import type { Poller } from '../src/server/poller.js';
import { prKey } from '../src/pr-key.js';

const KEY = prKey('paranext/paranext-core', 3105);
const URL = '/api/pr/paranext/paranext-core/3105/seen';

let app: FastifyInstance;
let store: Store;
const refresh = vi.fn(async () => {});

beforeEach(() => {
  refresh.mockClear();
  store = openStore(':memory:');
  app = Fastify();
  registerRoutes(app, { snapshot: () => null, refresh } as unknown as Poller, store);
});

const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

describe('POST /api/pr/:owner/:name/:number/seen', () => {
  it('stores the seen time and refreshes the board', async () => {
    const res = await post(URL, { asOf: '2026-12-15T10:00:00Z' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(store.getReviewSeenAt(KEY)).toBe('2026-12-15T10:00:00.000Z');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('stores a non-UTC offset as a UTC ISO string', async () => {
    await post(URL, { asOf: '2026-12-15T05:00:00-05:00' });
    expect(store.getReviewSeenAt(KEY)).toBe('2026-12-15T10:00:00.000Z');
  });

  it.each([
    ['missing', {}],
    ['not a date', { asOf: 'not a date' }],
    ['in the future', { asOf: new Date(Date.now() + 3600_000).toISOString() }],
  ])('rejects an asOf that is %s', async (_label, body) => {
    const res = await post(URL, body);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'bad asOf' });
    expect(store.getReviewSeenAt(KEY)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rejects a bad PR number', async () => {
    const res = await post('/api/pr/paranext/paranext-core/0/seen', { asOf: '2026-12-15T10:00:00Z' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'bad PR number' });
  });

  it('rejects a bad repo owner', async () => {
    const res = await post('/api/pr/a%20b/paranext-core/3105/seen', { asOf: '2026-12-15T10:00:00Z' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'bad repo' });
  });
});

describe('GET /api/board', () => {
  it('serves a shell with no reviewing time before the first poll', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/board' });
    expect(res.json()).toMatchObject({ fetchedAt: null, reviewingAsOf: null, stale: true });
  });
});
