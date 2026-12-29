import { expect, test } from 'vitest';
import { spreadWithinSeconds } from './timing.ts';

test('spreads the requests of one second at floor(k * 1000 / n)', () => {
  const times = Float64Array.of(1000, 1000, 1000, 5000, 7000, 7000);
  expect([...spreadWithinSeconds(times)]).toEqual([1000, 1333, 1666, 5000, 7000, 7500]);
});
