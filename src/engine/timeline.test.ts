import { expect, test } from 'vitest';
import { MAX_BUCKETS, planBuckets } from './timeline.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

test('uses the smallest round size that needs at most 120 buckets', () => {
  expect(planBuckets(0, HOUR, 0).bucketMs).toBe(60_000);
  expect(planBuckets(0, 119_000, 0)).toEqual({ startMs: 0, bucketMs: 1000, count: 120 });
  expect(planBuckets(0, 120_000, 0).bucketMs).toBe(5000);
});

test('day buckets start at midnight in the log offset', () => {
  // +03:00: local midnight is 21:00 UTC.
  const { startMs, bucketMs } = planBuckets(5 * HOUR, 5 * HOUR + 100 * DAY, 180);
  expect(bucketMs).toBe(DAY);
  expect(startMs).toBe(-3 * HOUR);
});

test('a stray date decades away still gives at most 120 buckets', () => {
  const plan = planBuckets(0, 40 * 365 * DAY, 0);
  expect(plan.count).toBeLessThanOrEqual(MAX_BUCKETS);
  expect(plan.startMs + plan.count * plan.bucketMs).toBeGreaterThan(40 * 365 * DAY);
});
