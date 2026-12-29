import { expect, test } from 'vitest';
import { parseWholeNumber } from './validate-rule.ts';

test.each([
  ['1', 1, 1],
  [' 20 ', 1, 20],
  ['0', 0, 0],
  ['1000000', 1, 1_000_000],
])('accepts %j with minimum %i', (text, min, value) => {
  expect(parseWholeNumber(text, min)).toEqual({ value });
});

test.each([['', 1], ['0', 1], ['-1', 0], ['1.5', 1], ['1e3', 1], ['ten', 1], ['1000001', 1]])(
  'refuses %j with minimum %i',
  (text, min) => {
    expect(parseWholeNumber(text, min)).toEqual({ error: `Enter a whole number from ${min} to 1,000,000.` });
  },
);
