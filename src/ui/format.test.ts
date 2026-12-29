import { expect, test } from 'vitest';
import { describeRule, formatDuration, formatOffset, formatRange, formatShare, formatTime } from './format.ts';

test('times are shown in the offset of the log, not of the browser', () => {
  const utcMs = Date.UTC(1999, 11, 31, 22, 30, 5);
  expect(formatTime(utcMs, 120)).toBe('2000-01-01 00:30:05');
  expect(formatOffset(120)).toBe('UTC+02:00');
  expect(formatOffset(-210)).toBe('UTC-03:30');
});

test('a small share is never rounded to 0% and a large one never to 100%', () => {
  expect(formatShare(0, 10)).toBe('0%');
  expect(formatShare(1, 100_000)).toBe('<0.1%');
  expect(formatShare(99_999, 100_000)).toBe('>99.9%');
  expect(formatShare(1, 3)).toBe('33.3%');
  expect(formatShare(3, 3)).toBe('100%');
  expect(formatShare(0, 0)).toBe('0%');
});

test('bucket sizes read naturally', () => {
  expect([1000, 30_000, 60_000, 900_000, 3_600_000, 10_800_000, 86_400_000, 172_800_000].map(formatDuration)).toEqual([
    '1 second', '30 seconds', '1 minute', '15 minutes', '1 hour', '3 hours', '1 day', '2 days',
  ]);
});

test('rules are described in one line', () => {
  expect(describeRule({ kind: 'nginx', rate: 10, per: 'second', burst: 20, nodelay: true })).toBe('nginx limit_req, 10r/s burst=20 nodelay');
  expect(describeRule({ kind: 'nginx', rate: 10, per: 'minute', burst: 0, nodelay: false })).toBe('nginx limit_req, 10r/m');
  expect(describeRule({ kind: 'fixed-window', limit: 100, windowSeconds: 60 })).toBe('Fixed window, 100 per 60 s');
  expect(describeRule({ kind: 'token-bucket', capacity: 5, refillTokens: 1, refillSeconds: 2 })).toBe('Token bucket, capacity 5, refill 1 per 2 s');
});

test('a range starts with the smaller number, and equal numbers are written once', () => {
  expect(formatRange(599, 4)).toBe('4 to 599');
  expect(formatRange(1000, 2500)).toBe('1,000 to 2,500');
  expect(formatRange(7, 7)).toBe('7');
  expect(formatRange(599, 4, (n) => formatShare(n, 601))).toBe('0.7% to 99.7%');
});
