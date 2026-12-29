import { expect, test } from 'vitest';
import { createLimiter, type Rule } from './limiters.ts';

/** Sends requests at the given times through one client's limiter. A = allowed, D = delayed, B = blocked. */
function decide(rule: Rule, timesMs: number[]): string {
  const limiter = createLimiter(rule);
  return timesMs.map((t) => ({ allowed: 'A', delayed: 'D', blocked: 'B' })[limiter.decide(t)]).join('');
}
const seconds = (...values: number[]) => values.map((s) => s * 1000);

// The arithmetic behind each expected value is written out in HOW_IT_WORKS.md.

const fixed: Rule = { kind: 'fixed-window', limit: 3, windowSeconds: 60 };

test('fixed window: the fourth request in a window is blocked, a new window starts empty', () => {
  expect(decide(fixed, seconds(0, 10, 20, 30, 60))).toBe('AAABA');
});

test('fixed window: twice the limit fits around a window edge (known weakness)', () => {
  expect(decide(fixed, seconds(59, 59, 59, 60, 60, 60))).toBe('AAAAAA');
});

const sliding: Rule = { kind: 'sliding-window', limit: 3, windowSeconds: 60 };

test('sliding window: no double burst at the edge, and blocked requests were never counted', () => {
  // At 119 the requests from 59 are exactly 60 s old, so expired. The blocked ones at 60 left no trace.
  expect(decide(sliding, seconds(59, 59, 59, 60, 60, 60, 119))).toBe('AAABBBA');
});

test('sliding window: one millisecond before expiry is still counted', () => {
  expect(decide(sliding, [0, 0, 0, 59_999, 60_000])).toBe('AAABA');
});

const bucket: Rule = { kind: 'token-bucket', capacity: 2, refillTokens: 1, refillSeconds: 10 };

test('token bucket: half a token is not enough, and a blocked request takes nothing', () => {
  expect(decide(bucket, seconds(0, 0, 0, 5, 10))).toBe('AABBA');
});

test('token bucket: never holds more than its capacity', () => {
  expect(decide(bucket, seconds(0, 1000, 1000, 1000))).toBe('AAAB');
});

test('token bucket: the largest inputs still refill exactly to capacity', () => {
  const large: Rule = { kind: 'token-bucket', capacity: 1_000_000, refillTokens: 1, refillSeconds: 1_000_000 };
  const limiter = createLimiter(large);
  for (let i = 0; i < 1_000_000; i++) limiter.decide(0);
  expect(limiter.decide(999_999_999)).toBe('blocked');
  expect(limiter.decide(1_000_000_000)).toBe('allowed');
});

const SPEC_TIMES = [0, 0, 0, 500, 600, 1000];

test('nginx nodelay: 2r/s burst=1', () => {
  const rule: Rule = { kind: 'nginx', rate: 2, per: 'second', burst: 1, nodelay: true };
  expect(decide(rule, SPEC_TIMES)).toBe('AABABA');
});

test('nginx without nodelay: the same requests pass, but late', () => {
  const rule: Rule = { kind: 'nginx', rate: 2, per: 'second', burst: 1, nodelay: false };
  expect(decide(rule, SPEC_TIMES)).toBe('ADBDBD');
});

test('nginx: 10r/m is cut to 0.166 r/s, so 6 seconds are not quite enough', () => {
  const rule: Rule = { kind: 'nginx', rate: 10, per: 'minute', burst: 0, nodelay: false };
  expect(decide(rule, [0, 6000])).toBe('AB');
  expect(decide(rule, [0, 6025])).toBe('AA');
});

test('token bucket (capacity b + 1) and nginx (burst b, nodelay) decide the same', () => {
  let seed = 42;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const [rate, burst] of [[1, 0], [2, 1], [7, 5], [10, 20]]) {
    const times: number[] = [];
    let now = 0;
    for (let i = 0; i < 5000; i++) times.push((now += Math.floor((random() * 2200) / rate) * (random() < 0.5 ? 0 : 1)));
    const nginx = decide({ kind: 'nginx', rate, per: 'second', burst, nodelay: true }, times);
    const tokens = decide({ kind: 'token-bucket', capacity: burst + 1, refillTokens: rate, refillSeconds: 1 }, times);
    expect(nginx).toContain('B');
    expect(nginx).toBe(tokens);
  }
});
