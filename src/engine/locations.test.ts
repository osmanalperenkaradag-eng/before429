import { expect, test } from 'vitest';
import { seededRandom } from '../sample/generate-log.ts';
import { planLocations } from './locations.ts';
import { isInFilter } from './path-filter.ts';

test('a left-out prefix inside an included one gets its own block', () => {
  expect(planLocations({ include: ['/api/'], exclude: ['/api/health', '/static/'] })).toEqual({ limited: ['/api/'], unlimited: ['/api/health'] });
});

test('only left-out prefixes: everything else is location /', () => {
  expect(planLocations({ include: [], exclude: ['/static/'] })).toEqual({ limited: ['/'], unlimited: ['/static/'] });
});

test('an included prefix under a left-out one disappears', () => {
  expect(planLocations({ include: ['/api/v2/', '/x'], exclude: ['/api/'] })).toEqual({ limited: ['/x'], unlimited: [] });
  expect(planLocations({ include: ['/api/v2/'], exclude: ['/api/'] })).toEqual({ problem: expect.stringContaining('Nothing is left') });
  expect(planLocations({ include: ['/a'], exclude: ['/a'] })).toHaveProperty('problem');
});

test.each(['/a b', '/a;b', '/a{b', '/$a', '/a"b', '/café', "/a'b", '/a\\b'])('no config is guessed for %s', (prefix) => {
  expect(planLocations({ include: [prefix], exclude: [] })).toEqual({ problem: expect.stringContaining(prefix) });
  expect(planLocations({ include: [], exclude: [prefix] })).toHaveProperty('problem');
});

/** What nginx does with prefix locations: the longest one that matches is used. */
function nginxLimits(path: string, plan: { limited: string[]; unlimited: string[] }): boolean {
  const matching = [...plan.limited, ...plan.unlimited].filter((prefix) => path.startsWith(prefix));
  const longest = matching.sort((a, b) => b.length - a.length)[0];
  return longest !== undefined && plan.limited.includes(longest);
}

test('nginx picks the limited block for exactly the paths in the filter, for random filters', () => {
  const random = seededRandom(7);
  const pick = (n: number) => Math.floor(random() * n);
  const path = () => `/${Array.from({ length: pick(5) }, () => 'ab/'[pick(3)]).join('')}`.replace(/\/+/g, '/');
  const some = (n: number) => [...new Set(Array.from({ length: pick(n) }, path))];
  let limited = 0;
  for (let round = 0; round < 3000; round++) {
    const filter = { include: some(4), exclude: some(4) };
    if (filter.include.length + filter.exclude.length === 0) continue;
    const plan = planLocations(filter);
    for (let i = 0; i < 30; i++) {
      const candidate = path();
      const expected = isInFilter(candidate, filter);
      if (expected) limited++;
      expect('problem' in plan ? false : nginxLimits(candidate, plan), JSON.stringify({ filter, candidate })).toBe(expected);
    }
  }
  expect(limited).toBeGreaterThan(1000);
});
