import { expect, test } from 'vitest';
import { parseIsoTimestamp, parseTimestamp } from './timestamp.ts';

const utc = (text: string) => {
  const parsed = parseTimestamp(text);
  return parsed && new Date(parsed.utcMs).toISOString();
};

test('a negative offset is added to reach UTC', () => {
  expect(utc('10/Oct/2000:13:55:36 -0700')).toBe('2000-10-10T20:55:36.000Z');
});

test('a positive offset can move the date into the previous year', () => {
  expect(utc('01/Jan/2000:00:30:00 +0200')).toBe('1999-12-31T22:30:00.000Z');
});

test('offsets with minutes work', () => {
  expect(utc('10/Oct/2000:05:30:00 +0530')).toBe('2000-10-10T00:00:00.000Z');
  expect(parseTimestamp('10/Oct/2000:05:30:00 -0330')?.offsetMinutes).toBe(-210);
});

test('the clock going back in autumn does not reorder requests', () => {
  // New York, 29 Oct 2000: 01:59:59 -0400 is followed by 01:00:00 -0500.
  const before = parseTimestamp('29/Oct/2000:01:59:59 -0400')!.utcMs;
  const after = parseTimestamp('29/Oct/2000:01:00:00 -0500')!.utcMs;
  expect(after - before).toBe(1000);
});

test.each([
  '31/Feb/2026:10:00:00 +0000',
  '29/Feb/2025:10:00:00 +0000',
  '00/Jan/2026:10:00:00 +0000',
  '10/Oct/2026:25:00:00 +0000',
  '10/Oct/2026:10:60:00 +0000',
  '10/Oct/2026:10:00:60 +0000',
  '10/Okt/2026:10:00:00 +0000',
  '10/Oct/2026:10:00:00 +9900',
  '10/Oct/2026:10:00:00',
  '2026-10-10T10:00:00Z',
])('refuses %s', (text) => {
  expect(parseTimestamp(text)).toBeNull();
});

test('29 February exists in a leap year', () => {
  expect(utc('29/Feb/2024:10:00:00 +0000')).toBe('2024-02-29T10:00:00.000Z');
});

test('ISO times: fraction, offset and Z', () => {
  const iso = (text: string) => parseIsoTimestamp(text);
  expect(iso('2018-07-02T22:22:48.364999Z')).toEqual({ utcMs: Date.UTC(2018, 6, 2, 22, 22, 48, 364), offsetMinutes: 0 });
  expect(iso('2026-03-10T08:00:01+03:00')).toEqual({ utcMs: Date.UTC(2026, 2, 10, 5, 0, 1), offsetMinutes: 180 });
  expect(iso('2026-03-10T08:00:01.5-03:30')).toEqual({ utcMs: Date.UTC(2026, 2, 10, 11, 30, 1, 500), offsetMinutes: -210 });
  for (const text of ['2026-02-31T08:00:01Z', '2026-13-01T08:00:01Z', '2026-03-10T08:00:01', '2026-03-10 08:00:01Z']) expect(iso(text)).toBeNull();
});
