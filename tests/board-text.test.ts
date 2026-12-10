import { describe, expect, it } from 'vitest';
import { headlineText } from '../client/src/buckets.js';

const b = (...buckets: string[]) => buckets.map((bucket) => ({ bucket }));

describe('headlineText', () => {
  it('says nothing needs you when every counted bucket is empty', () => {
    expect(headlineText({ items: b('waiting-on-reviewer', 'draft'), reviewing: b('review-quiet') }))
      .toBe('Nothing needs you right now');
  });

  it('names each non-empty bucket in order', () => {
    expect(headlineText({
      items: b('ready-to-merge', 'blocked-mechanically', 'needs-your-response', 'needs-your-response'),
      reviewing: b('review-needs-you'),
    })).toBe('1 blocked · 2 need your response · 1 ready to merge · 1 review waiting on you');
  });

  it('uses the singular verb for one response and the plural noun for reviews', () => {
    expect(headlineText({
      items: b('needs-your-response'),
      reviewing: b('review-needs-you', 'review-needs-you'),
    })).toBe('1 needs your response · 2 reviews waiting on you');
  });

  it('shows a single part with nothing repeated', () => {
    expect(headlineText({ items: b('ready-to-merge', 'ready-to-merge'), reviewing: [] }))
      .toBe('2 ready to merge');
  });
});
