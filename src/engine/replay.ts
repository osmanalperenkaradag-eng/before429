import type { GroupedRequests } from '../parser/group-by-client.ts';
import { createLimiter, type Rule } from './limiters.ts';
import { planBuckets, type Timeline } from './timeline.ts';
import { type ReplayTiming, spreadWithinSeconds } from './timing.ts';

export interface ReplayResult {
  total: number;
  blocked: number;
  delayed: number;
  blockedClients: number;
  blockedByClient: Uint32Array;
  delayedByClient: Uint32Array;
  timeline: Timeline;
}

/** Runs every request in the log through the rule. Clients never affect each other. */
export function replay(requests: GroupedRequests, rule: Rule, timing: ReplayTiming, offsetMinutes: number): ReplayResult {
  const { times, starts } = requests;
  const clientCount = starts.length - 1;
  const timeline = emptyTimeline(times, offsetMinutes);
  const blockedByClient = new Uint32Array(clientCount);
  const delayedByClient = new Uint32Array(clientCount);
  let blocked = 0;
  let delayed = 0;
  let blockedClients = 0;

  for (let client = 0; client < clientCount; client++) {
    const limiter = createLimiter(rule);
    const logged = times.subarray(starts[client], starts[client + 1]);
    for (const time of timing === 'evenly-spread' ? spreadWithinSeconds(logged) : logged) {
      const decision = limiter.decide(time);
      if (decision === 'blocked') blockedByClient[client]++;
      if (decision === 'delayed') delayedByClient[client]++;
      timeline[decision][Math.floor((time - timeline.startMs) / timeline.bucketMs)]++;
    }
    blocked += blockedByClient[client];
    delayed += delayedByClient[client];
    if (blockedByClient[client] > 0) blockedClients++;
  }

  return { total: times.length, blocked, delayed, blockedClients, blockedByClient, delayedByClient, timeline };
}

function emptyTimeline(times: Float64Array, offsetMinutes: number): Timeline {
  if (times.length === 0) return { startMs: 0, bucketMs: 1000, allowed: [], delayed: [], blocked: [] };
  let first = Infinity;
  let last = -Infinity;
  for (const time of times) {
    first = Math.min(first, time);
    last = Math.max(last, time);
  }
  const { startMs, bucketMs, count } = planBuckets(first, last, offsetMinutes);
  const zeros = () => new Array<number>(count).fill(0);
  return { startMs, bucketMs, allowed: zeros(), delayed: zeros(), blocked: zeros() };
}

export interface ClientComparison {
  onlyA: number;
  onlyB: number;
  both: number;
}

/** Counts the clients that rule A, rule B or both blocked at least once. */
export function compareClients(blockedByA: Uint32Array, blockedByB: Uint32Array): ClientComparison {
  const result = { onlyA: 0, onlyB: 0, both: 0 };
  blockedByA.forEach((a, client) => {
    const b = blockedByB[client];
    if (a > 0 && b > 0) result.both++;
    else if (a > 0) result.onlyA++;
    else if (b > 0) result.onlyB++;
  });
  return result;
}
