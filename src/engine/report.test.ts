import { expect, test } from 'vitest';
import { readLog } from '../parser/read-log.ts';
import { applyPathFilter } from './path-filter.ts';
import { buildReports, estimatesDisagree } from './report.ts';
import type { Rule } from './limiters.ts';

const line = (client: string) => `${client} - - [10/Oct/2000:13:55:01 +0200] "GET / HTTP/1.1" 200 5 "-" "curl/8"`;
const onePerSecond: Rule = { kind: 'fixed-window', limit: 1, windowSeconds: 1 };
const twoPerSecond: Rule = { kind: 'fixed-window', limit: 2, windowSeconds: 1 };
const nginx: Rule = { kind: 'nginx', rate: 3, per: 'second', burst: 0, nodelay: false };

const log = await readLog(new Blob([['a', 'b', 'b', 'c', 'c', 'c'].map(line).join('\n')]));

test('lists only blocked clients, most blocked first', () => {
  const { reports } = buildReports(log, [onePerSecond], 'as-logged');
  expect(reports[0].topClients).toEqual([
    { name: 'c', requests: 3, blocked: { 'as-logged': 2, 'evenly-spread': 2 }, hints: [expect.stringContaining('may be a script')] },
    { name: 'b', requests: 2, blocked: { 'as-logged': 1, 'evenly-spread': 1 }, hints: [expect.stringContaining('may be a script')] },
  ]);
});

test('always gives both timing estimates, whichever one is chosen', () => {
  for (const timing of ['as-logged', 'evenly-spread'] as const) {
    const { reports } = buildReports(log, [nginx], timing);
    expect(reports[0].estimates).toEqual({
      'as-logged': { blocked: 3, blockedClients: 2 },
      // c: 0, 333, 666 ms. 3 r/s drains 999 thousandths in 333 ms, one too few.
      'evenly-spread': { blocked: 1, blockedClients: 1 },
    });
    expect(reports[0].blocked).toBe(reports[0].estimates?.[timing].blocked);
  }
});

test('compares two rules by client', () => {
  const { reports, comparison } = buildReports(log, [onePerSecond, twoPerSecond], 'as-logged');
  expect(reports).toHaveLength(2);
  expect(comparison).toEqual({ onlyA: 1, onlyB: 0, both: 1 });
});

test('one rule has nothing to compare with', () => {
  expect(buildReports(log, [onePerSecond], 'as-logged').comparison).toBeNull();
});

test('with milliseconds there is one result, and the timing choice changes nothing', async () => {
  const at = (msec: string) => `${line('a')} msec=${msec} request_time=0.000`;
  const precise = await readLog(new Blob([['971178901.000', '971178901.100', '971178901.500'].map(at).join('\n')]));
  for (const timing of ['as-logged', 'evenly-spread'] as const) {
    // 3 r/s lets a request through every 334 ms: the one after 100 ms is blocked.
    expect(buildReports(precise, [nginx], timing).reports[0]).toMatchObject({
      timing: 'milliseconds', blocked: 1, blockedClients: 1, estimates: null, topClients: [{ name: 'a', blocked: { milliseconds: 1 } }],
    });
  }
});

test('estimates disagree when one is more than twice the other', () => {
  const estimates = (a: number, b: number) => ({
    'as-logged': { blocked: 1000, blockedClients: a },
    'evenly-spread': { blocked: 1000, blockedClients: b },
  });
  expect(estimatesDisagree(estimates(599, 4))).toBe(true);
  expect(estimatesDisagree(estimates(4, 599))).toBe(true);
  expect(estimatesDisagree(estimates(1, 0))).toBe(true);
  expect(estimatesDisagree(estimates(10, 5))).toBe(false);
  expect(estimatesDisagree(estimates(0, 0))).toBe(false);
});

test('estimates of requests can disagree when those of clients do not', () => {
  expect(
    estimatesDisagree({
      'as-logged': { blocked: 1195, blockedClients: 7 },
      'evenly-spread': { blocked: 413, blockedClients: 7 },
    }),
  ).toBe(true);
});

test('with a path filter, clients and requests outside it are not counted', async () => {
  const withPath = (client: string, path: string) => line(client).replace('GET / ', `GET ${path} `);
  const mixed = await readLog(new Blob([[withPath('a', '/api'), withPath('a', '/api'), withPath('a', '/x'), withPath('b', '/x')].join('\n')]));
  const { requests } = applyPathFilter(mixed, { include: ['/api'], exclude: [] });
  const [report] = buildReports(mixed, [onePerSecond], 'as-logged', requests).reports;
  expect(report).toMatchObject({ total: 2, clientCount: 1, blocked: 1, topClients: [{ name: 'a', requests: 2 }] });
});
