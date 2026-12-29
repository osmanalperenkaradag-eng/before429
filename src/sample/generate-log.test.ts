import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { readLog } from '../parser/read-log.ts';
import { generateLog, generatePreciseLog } from './generate-log.ts';

test('the same seed gives the same log', () => {
  expect([...generateLog(2000, 1)]).toEqual([...generateLog(2000, 1)]);
  expect([...generateLog(2000, 1)]).not.toEqual([...generateLog(2000, 2)]);
});

test('has the requested length, a few bad lines and only documentation addresses', async () => {
  const { summary, clients } = await readLog(new Blob([[...generateLog(20_000, 1)].join('\n')]));
  expect(summary.totalLines).toBe(20_000);
  expect(summary.badLines).toBe(5);
  expect(summary.backwardsLines).toBe(0);
  expect(clients.length).toBeGreaterThan(100);
  for (const { name } of clients) expect(name).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.|^2001:db8::/);
});

test('the ordinary sample is still the one that old measurements used', () => {
  const hash = createHash('sha256').update([...generateLog(50_000, 1)].join('\n')).digest('hex');
  expect(hash).toBe('0a289acda5639b067450a44fd80f5bc95d12ab0a2d6d36519ab225c7a5a76400');
});

test('the sample with milliseconds has the same requests, each with its arrival', async () => {
  const lines = generatePreciseLog(20_000, 1);
  expect(lines).toEqual(generatePreciseLog(20_000, 1));
  const precise = await readLog(new Blob([lines.join('\n')]));
  const ordinary = await readLog(new Blob([[...generateLog(20_000, 1)].join('\n')]));
  expect(precise.summary).toMatchObject({ totalLines: 20_000, badLines: 5, millisecondLines: 19_995 });
  expect(precise.clients.length).toBeGreaterThan(590);

  // Cut to seconds, the arrivals are those of the ordinary sample. Five other lines are damaged, so allow for them.
  const count = (log: typeof precise) => Map.groupBy(log.requests.times, (time) => Math.floor(time / 1000));
  const [a, b] = [count(precise), count(ordinary)];
  let different = 0;
  for (const second of new Set([...a.keys(), ...b.keys()])) different += Math.abs((a.get(second)?.length ?? 0) - (b.get(second)?.length ?? 0));
  expect(different).toBeLessThanOrEqual(10);
});

test('nginx writes a line when the request ends, so the lines are in that order', () => {
  const ends = generatePreciseLog(5000, 1).flatMap((line) => Number(/msec=([\d.]+)/.exec(line)?.[1] ?? NaN)).filter((end) => !Number.isNaN(end));
  expect(ends).toEqual(ends.toSorted((x, y) => x - y));
});
