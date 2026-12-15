import { describe, expect, it } from 'vitest';
import {
  ageTooltip, bucketHeading, CHECK_LABEL, headlineText, seenAsOf,
} from '../client/src/buckets.js';

const b = (...buckets: string[]) => buckets.map((bucket) => ({ bucket }));
const FRESH = { stale: false, fetchedAt: '2026-09-11T12:00:00Z' };

describe('headlineText', () => {
  it('says nothing needs you when every counted bucket is empty', () => {
    expect(headlineText({ ...FRESH, items: b('waiting-on-reviewer', 'draft'), reviewing: b('review-quiet') }))
      .toBe('Nothing needs you right now');
  });

  it('names each non-empty bucket in order', () => {
    expect(headlineText({
      ...FRESH,
      items: b('ready-to-merge', 'blocked-mechanically', 'needs-your-response', 'needs-your-response'),
      reviewing: b('review-needs-you'),
    })).toBe('1 blocked · 2 need your response · 1 ready to merge · 1 review waiting on you');
  });

  it('uses the singular verb for one response and the plural noun for reviews', () => {
    expect(headlineText({
      ...FRESH,
      items: b('needs-your-response'),
      reviewing: b('review-needs-you', 'review-needs-you'),
    })).toBe('1 needs your response · 2 reviews waiting on you');
  });

  it('shows a single part with nothing repeated', () => {
    expect(headlineText({ ...FRESH, items: b('ready-to-merge', 'ready-to-merge'), reviewing: [] }))
      .toBe('2 ready to merge');
  });

  it('does not give the all-clear before any data has arrived', () => {
    expect(headlineText({ stale: true, fetchedAt: null, items: [], reviewing: [] }))
      .toBe('No data yet');
  });

  it('keeps a real all-clear when a later poll fails', () => {
    expect(headlineText({ stale: true, fetchedAt: '2026-09-11T12:00:00Z', items: [], reviewing: [] }))
      .toBe('Nothing needs you right now');
  });

  it('still names the buckets on a stale board that has data', () => {
    expect(headlineText({ stale: true, fetchedAt: '2026-09-11T12:00:00Z', items: b('ready-to-merge'), reviewing: [] }))
      .toBe('1 ready to merge');
  });
});

describe('ageTooltip', () => {
  const NOW = Date.parse('2026-09-11T12:00:00Z');

  it('has no tooltip when the card has no age', () => {
    expect(ageTooltip(null, null, NOW)).toBeUndefined();
  });

  it('spells out days and names the event', () => {
    expect(ageTooltip("the reviewer's latest activity", '2026-09-05T12:00:00Z', NOW))
      .toBe("6 days since the reviewer's latest activity");
  });

  it('uses the singular unit', () => {
    expect(ageTooltip('you posted it to Discord', '2026-09-11T11:00:00Z', NOW))
      .toBe('1 hour since you posted it to Discord');
  });

  it('uses minutes under an hour', () => {
    expect(ageTooltip('you approved', '2026-09-11T11:30:00Z', NOW))
      .toBe('30 minutes since you approved');
  });

  it('falls back to a neutral event', () => {
    expect(ageTooltip(null, '2026-09-11T11:30:00Z', NOW))
      .toBe('30 minutes since the last activity');
  });
});

describe('CHECK_LABEL', () => {
  it('labels each check state', () => {
    expect(CHECK_LABEL).toEqual({
      fail: 'Checks failing', pending: 'Checks running', pass: 'Checks passing',
    });
  });
});

describe('bucketHeading', () => {
  const a = (...states: string[]) => states.map((afterApproval) => ({ afterApproval }));

  it('shows just the count when nothing is unread', () => {
    expect(bucketHeading('You approved', a('clear', 'clear'))).toBe('You approved (2)');
  });

  it('adds one new reply', () => {
    expect(bucketHeading('You approved', a('unread', 'clear', 'clear', 'request')))
      .toBe('You approved (4 · 1 new reply)');
  });

  it('pluralises new replies', () => {
    expect(bucketHeading('You approved', a('unread', 'unread', 'clear')))
      .toBe('You approved (3 · 2 new replies)');
  });

  it('does not count requests as new replies', () => {
    expect(bucketHeading('You approved', a('request', 'request'))).toBe('You approved (2)');
  });

  it('copes with items that have no afterApproval', () => {
    expect(bucketHeading('Needs your review', [{}, { afterApproval: null }])).toBe('Needs your review (2)');
  });
});

describe('seenAsOf', () => {
  it('stamps Seen with when the Others\' PRs search started, not when the board was built', () => {
    expect(seenAsOf({ reviewingAsOf: '2026-09-11T11:00:00.000Z', fetchedAt: '2026-09-11T12:00:00.000Z' }))
      .toBe('2026-09-11T11:00:00.000Z');
  });

  it('falls back to fetchedAt only when there is no reviewing time', () => {
    expect(seenAsOf({ reviewingAsOf: null, fetchedAt: '2026-09-11T12:00:00.000Z' }))
      .toBe('2026-09-11T12:00:00.000Z');
  });
});
