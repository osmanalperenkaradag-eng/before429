import { expect, test } from 'vitest';
import { groupByClient } from '../parser/group-by-client.ts';
import type { Rule } from './limiters.ts';
import { compareClients, replay } from './replay.ts';

const tenPerSecond: Rule = { kind: 'nginx', rate: 10, per: 'second', burst: 0, nodelay: false };

function steadyClient(perSecond: number, seconds: number) {
  const times = Float64Array.from({ length: perSecond * seconds }, (_, i) => Math.floor(i / perSecond) * 1000);
  return groupByClient(times, new Uint32Array(times.length), 1);
}

test('a steady 10 r/s client: mostly blocked as logged, untouched when evenly spread', () => {
  const requests = steadyClient(10, 5);
  expect(replay(requests, tenPerSecond, 'as-logged', 0)).toMatchObject({ total: 50, blocked: 45, blockedClients: 1 });
  expect(replay(requests, tenPerSecond, 'evenly-spread', 0)).toMatchObject({ total: 50, blocked: 0, blockedClients: 0 });
});

test('clients do not share a limit', () => {
  const requests = groupByClient(Float64Array.of(0, 0, 0), Uint32Array.of(0, 1, 1), 2);
  const result = replay(requests, tenPerSecond, 'as-logged', 0);
  expect([...result.blockedByClient]).toEqual([0, 1]);
});

test('delayed requests are counted apart from blocked ones', () => {
  const requests = groupByClient(Float64Array.of(0, 0, 0), new Uint32Array(3), 1);
  const result = replay(requests, { ...tenPerSecond, burst: 1 }, 'as-logged', 0);
  expect(result).toMatchObject({ blocked: 1, delayed: 1 });
  expect([...result.delayedByClient]).toEqual([1]);
});

test('the timeline adds up to the totals', () => {
  const { timeline } = replay(steadyClient(10, 5), tenPerSecond, 'as-logged', 0);
  expect(timeline.bucketMs).toBe(1000);
  expect(timeline.allowed).toEqual([1, 1, 1, 1, 1]);
  expect(timeline.blocked).toEqual([9, 9, 9, 9, 9]);
});

test('an empty log gives an empty result', () => {
  const requests = groupByClient(new Float64Array(0), new Uint32Array(0), 0);
  expect(replay(requests, tenPerSecond, 'as-logged', 0)).toMatchObject({ total: 0, blocked: 0, blockedClients: 0 });
});

test('compares which clients two rules block', () => {
  expect(compareClients(Uint32Array.of(1, 0, 5, 0), Uint32Array.of(0, 2, 1, 0))).toEqual({ onlyA: 1, onlyB: 1, both: 1 });
});

test('evenly spread timing looks at one client at a time', () => {
  // Two clients with 2 requests each in the same second: each gets 0 and 500 ms, not 0, 250, 500, 750.
  const requests = groupByClient(Float64Array.of(0, 0, 0, 0), Uint32Array.of(0, 0, 1, 1), 2);
  const twoPerSecond: Rule = { kind: 'nginx', rate: 2, per: 'second', burst: 0, nodelay: false };
  expect(replay(requests, twoPerSecond, 'evenly-spread', 0).blocked).toBe(0);
});
