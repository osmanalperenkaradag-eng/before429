import { expect, test } from 'vitest';
import type { Rule } from '../src/engine/limiters.ts';
import { compareWithNginx, type LoggedRequest } from './compare.ts';

const rule: Rule = { kind: 'nginx', rate: 2, per: 'second', burst: 0, nodelay: false };
const request = (client: string, timeMs: number, nginx: LoggedRequest['nginx']): LoggedRequest => ({ client, timeMs, nginx });

test('sorts every request into one of four outcomes', () => {
  const requests = [
    request('a', 0, 'allowed'), // first request, both allow
    request('a', 100, 'blocked'), // both block
    request('a', 200, 'allowed'), // Before429 blocks: only 0.4 of a request drained
    request('a', 600, 'blocked'), // Before429 allows: 600 ms since the first
  ];
  expect(compareWithNginx(requests, rule, 'as-logged')).toEqual({
    total: 4, bothAllowed: 1, bothBlocked: 1, onlyNginx: 1, onlyBefore429: 1, sameDecision: 2, clientCountError: 0,
  });
});

test('a delayed request that we call allowed is not the same decision, but neither blocked it', () => {
  const result = compareWithNginx([request('a', 0, 'delayed')], rule, 'as-logged');
  expect(result).toMatchObject({ bothAllowed: 1, sameDecision: 0 });
});

test('clients are separate and out-of-order lines are sorted', () => {
  const requests = [request('a', 500, 'allowed'), request('b', 0, 'allowed'), request('a', 0, 'allowed')];
  expect(compareWithNginx(requests, rule, 'as-logged')).toMatchObject({ bothAllowed: 3 });
});

test('evenly spread timing is applied per client', () => {
  const requests = [request('a', 0, 'allowed'), request('b', 0, 'allowed'), request('a', 0, 'allowed')];
  expect(compareWithNginx(requests, rule, 'evenly-spread')).toMatchObject({ bothAllowed: 3 });
});

test('adds up how far the blocked count of each client is off', () => {
  const requests = [
    request('a', 0, 'blocked'), // nginx 1, Before429 0
    request('b', 0, 'allowed'), // nginx 0, Before429 1
    request('b', 0, 'allowed'),
  ];
  expect(compareWithNginx(requests, rule, 'as-logged').clientCountError).toBe(2);
});
