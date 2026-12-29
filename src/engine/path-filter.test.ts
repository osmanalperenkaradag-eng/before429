import { expect, test } from 'vitest';
import { readLog } from '../parser/read-log.ts';
import { applyPathFilter, isInFilter, parsePrefixes, type PathFilter } from './path-filter.ts';

const line = (client: string, second: string, target: string) =>
  `${client} - - [10/Oct/2000:13:55:${second} +0000] "GET ${target} HTTP/1.1" 200 5 "-" "curl/8"`;
const at = (second: number) => Date.UTC(2000, 9, 10, 13, 55, second);
const LOG = [
  line('a', '03', '/api/x?q=1'),
  line('b', '01', '/static/1.js'),
  line('a', '01', '/%61pi//health'),
  line('a', '02', '/static/2.js'),
  line('b', '04', '/apiary'),
  'c - - [10/Oct/2000:13:55:05 +0000] "\\x16\\x03" 400 0 "-" "-"',
].join('\n');
const log = await readLog(new Blob([LOG]));

test.each<[string, PathFilter, number[], number[], number]>([
  ['nothing set keeps all, also requests without a path', { include: [], exclude: [] }, [0, 3, 5, 6], [1, 2, 3, 1, 4, 5].map(at), 6],
  ['include is a prefix, not a folder', { include: ['/api'], exclude: [] }, [0, 2, 3, 3], [1, 3, 4].map(at), 3],
  ['include with a slash', { include: ['/api/'], exclude: [] }, [0, 2, 2, 2], [1, 3].map(at), 2],
  ['leaving out wins', { include: ['/api/'], exclude: ['/api/health'] }, [0, 1, 1, 1], [at(3)], 1],
  ['only leaving out', { include: [], exclude: ['/static/'] }, [0, 2, 3, 3], [1, 3, 4].map(at), 3],
  ['nothing left', { include: ['/none'], exclude: [] }, [0, 0, 0, 0], [], 0],
])('%s', (_name, filter, starts, times, kept) => {
  const result = applyPathFilter(log, filter);
  expect([...result.requests.starts]).toEqual(starts);
  expect([...result.requests.times]).toEqual(times);
  expect(result.counts).toEqual({ kept, total: 6, withoutPath: 1 });
});

test('letter case matters', () => {
  expect(isInFilter('/API/x', { include: ['/api/'], exclude: [] })).toBe(false);
});

test('prefixes are read one per line, without blank lines and repeats', () => {
  expect(parsePrefixes(' /api/ \n\n/static/\n/api/')).toEqual({ prefixes: ['/api/', '/static/'] });
  expect(parsePrefixes('')).toEqual({ prefixes: [] });
});

test.each([
  ['api/', 'must start with /'],
  ['https://example.com/api', 'must start with /'],
  ['/api?x=1', 'query'],
  ['/a#b', 'query'],
  ['/a//b', 'never match'],
  ['/a/../b', 'never match'],
  ['/a/./b', 'never match'],
])('refuses %s', (text, reason) => {
  expect(parsePrefixes(text)).toEqual({ error: expect.stringContaining(reason) });
});

test('takes at most 20 prefixes', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `/p${i}`).join('\n');
  expect(parsePrefixes(lines(20))).toHaveProperty('prefixes');
  expect(parsePrefixes(lines(21))).toEqual({ error: expect.stringContaining('20') });
});
