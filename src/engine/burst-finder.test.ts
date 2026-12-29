import { expect, test } from 'vitest';
import { groupByClient } from '../parser/group-by-client.ts';
import { seededRandom } from '../sample/generate-log.ts';
import { blockedClientsAt, findBurst, requiredBursts, smallestBurst } from './burst-finder.ts';
import type { Rule } from './limiters.ts';
import { replay } from './replay.ts';
import type { ReplayTiming } from './timing.ts';

const oneClient = (...times: number[]) => groupByClient(Float64Array.from(times), new Uint32Array(times.length), 1);

test('worked example: 2 r/s needs burst 3', () => {
  // excess: 0, 1000, 2000, 2000, 2800, 3000 (see HOW_IT_WORKS.md)
  expect([...requiredBursts(oneClient(0, 0, 0, 500, 600, 1000), 2, 'second', 'milliseconds')]).toEqual([3]);
});

test('a peak just above a whole number needs the next burst', () => {
  // 10r/m is cut to 166: 6 s drain 996 of 1000, so the excess is 4.
  expect([...requiredBursts(oneClient(0, 6000), 10, 'minute', 'milliseconds')]).toEqual([1]);
});

test('the answer is the required burst of the first client that may not be blocked', () => {
  const required = Float64Array.of(3, 0, 7);
  expect([0, 1, 2, 3, 99].map((maxClients) => smallestBurst(required, maxClients))).toEqual([7, 3, 0, 0, 0]);
  expect([0, 2, 3, 6, 7].map((burst) => blockedClientsAt(required, burst))).toEqual([2, 2, 1, 1, 0]);
  expect(smallestBurst(new Float64Array(0), 0)).toBe(0);
});

/** Random traffic with quiet times, steady times and bursts. */
function randomTraffic(random: () => number, wholeSeconds: boolean) {
  const pick = (n: number) => Math.floor(random() * n);
  const clients = 1 + pick(6);
  const times: number[] = [];
  const ids: number[] = [];
  for (let id = 0; id < clients; id++) {
    let now = pick(5000);
    const typicalGap = [30, 200, 1000, 5000][pick(4)];
    for (let n = 1 + pick(60); n > 0; n--) {
      if (random() < 0.6) now += pick(typicalGap * 2);
      times.push(wholeSeconds ? Math.floor(now / 1000) * 1000 : now);
      ids.push(id);
    }
  }
  return groupByClient(Float64Array.from(times), Uint32Array.from(ids), clients);
}

test('equals brute force: a full replay for every burst from 0 to the peak', () => {
  const random = seededRandom(2026);
  const pick = (n: number) => Math.floor(random() * n);
  let answersAboveZero = 0;
  let moreBurstBlockedMoreRequests = 0;

  for (let round = 0; round < 400; round++) {
    const timing = (['milliseconds', 'as-logged', 'evenly-spread'] as ReplayTiming[])[round % 3];
    const requests = randomTraffic(random, timing !== 'milliseconds');
    const per = random() < 0.5 ? 'second' : 'minute';
    const rate = per === 'second' ? 1 + pick(8) : 1 + pick(300);
    const maxClients = pick(4);
    const ruleWith = (burst: number): Rule => ({ kind: 'nginx', rate, per, burst, nodelay: random() < 0.5 });

    // Brute force: try every burst until nobody is blocked, and one more.
    const bruteForce: number[] = [];
    let blockedRequests = Infinity;
    for (let burst = 0; bruteForce.at(-1) !== 0; burst++) {
      const result = replay(requests, ruleWith(burst), timing, 0);
      if (result.blocked > blockedRequests) moreBurstBlockedMoreRequests++;
      blockedRequests = result.blocked;
      bruteForce.push(result.blockedClients);
    }
    const expected = bruteForce.findIndex((blocked) => blocked <= maxClients);

    const required = requiredBursts(requests, rate, per, timing);
    expect(bruteForce.map((_, burst) => blockedClientsAt(required, burst))).toEqual(bruteForce);
    expect(smallestBurst(required, maxClients)).toBe(expected);
    if (expected > 0) answersAboveZero++;
  }
  expect(answersAboveZero).toBeGreaterThan(100);
  // Not claimed either way in the app. This only reports what the random traffic showed.
  console.log(`More burst blocked more requests in ${moreBurstBlockedMoreRequests} steps.`);
});

test('whole seconds give two separate answers', () => {
  // Ten requests in one second at 10 r/s: a burst of 9 as logged, none when evenly spread.
  const search = findBurst(oneClient(...Array(10).fill(0)), { rate: 10, per: 'second', maxClients: 0 }, false);
  expect(search.answers.map(({ timing, burst }) => [timing, burst])).toEqual([['as-logged', 9], ['evenly-spread', 0]]);
  const exact = findBurst(oneClient(0, 100, 200), { rate: 10, per: 'second', maxClients: 0 }, true);
  expect(exact.answers.map(({ timing, burst }) => [timing, burst])).toEqual([['milliseconds', 0]]);
});

test('the table shows each answer with the burst just below it', () => {
  const requests = groupByClient(new Float64Array(8 + 4), Uint32Array.from([...Array(8).fill(0), ...Array(4).fill(1)]), 2);
  const { rows, answers, clientCount } = findBurst(requests, { rate: 1, per: 'second', maxClients: 0 }, true);
  expect(clientCount).toBe(2);
  expect(answers[0].burst).toBe(7);
  expect(rows).toEqual([
    { burst: 0, blockedClients: [2] },
    { burst: 1, blockedClients: [2] },
    { burst: 2, blockedClients: [2] },
    { burst: 5, blockedClients: [1] },
    { burst: 6, blockedClients: [1] },
    { burst: 7, blockedClients: [0] },
  ]);
});

test('the chart line has a point wherever the number of blocked clients changes', () => {
  const requests = groupByClient(new Float64Array(8 + 4), Uint32Array.from([...Array(8).fill(0), ...Array(4).fill(1)]), 2);
  const { answers, chartEnd } = findBurst(requests, { rate: 1, per: 'second', maxClients: 0 }, true);
  expect(answers[0].steps).toEqual([[0, 2], [3, 1], [7, 0]]);
  expect(chartEnd).toBeGreaterThan(7);
});

test('clients without a request in the filter do not count', () => {
  const requests = groupByClient(Float64Array.of(0, 0), Uint32Array.of(1, 1), 3);
  expect(findBurst(requests, { rate: 1, per: 'second', maxClients: 0 }, true).clientCount).toBe(1);
});
