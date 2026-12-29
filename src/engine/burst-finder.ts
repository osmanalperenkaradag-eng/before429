import type { GroupedRequests } from '../parser/group-by-client.ts';
import { peakExcess } from './limiters.ts';
import { type ReplayTiming, spreadWithinSeconds } from './timing.ts';

/**
 * Finds the smallest nginx burst that blocks at most `maxClients` clients of this log.
 *
 * Why one pass is enough: nginx only compares `burst` with a client's excess, it never adds it.
 * So until a client's first block, its excess is the same for every burst. Replay the client
 * once without a limit and remember the highest excess, the peak:
 *   peak <= burst * 1000  ->  no request is ever above the limit
 *   peak >  burst * 1000  ->  the first request above the limit is blocked
 * The client therefore needs a burst of peak / 1000, rounded up, and a larger burst never
 * blocks more CLIENTS. This says nothing about the number of blocked REQUESTS: after a first
 * block the histories differ.
 */
export interface BurstQuestion {
  rate: number;
  per: 'second' | 'minute';
  maxClients: number;
}

export interface BurstAnswer {
  timing: ReplayTiming;
  burst: number;
  /** [burst, blocked clients from this burst on], up to the end of the chart. */
  steps: [number, number][];
}

export interface BurstSearch {
  question: BurstQuestion;
  clientCount: number;
  /** One answer for a log with milliseconds, two for whole seconds. They are never merged. */
  answers: BurstAnswer[];
  /** blockedClients has one number per answer. */
  rows: { burst: number; blockedClients: number[] }[];
  chartEnd: number;
}

/** The smallest burst with which each client is never blocked. */
export function requiredBursts(
  { times, starts }: GroupedRequests,
  rate: number,
  per: 'second' | 'minute',
  timing: ReplayTiming,
): Float64Array {
  return Float64Array.from({ length: starts.length - 1 }, (_, client) => {
    const logged = times.subarray(starts[client], starts[client + 1]);
    const peak = peakExcess(rate, per, timing === 'evenly-spread' ? spreadWithinSeconds(logged) : logged);
    return Math.ceil(peak / 1000);
  });
}

export function blockedClientsAt(required: Float64Array, burst: number): number {
  return required.reduce((count, needed) => (needed > burst ? count + 1 : count), 0);
}

/** With the needs sorted from high to low, the first `maxClients` may be blocked. The next one may not. */
export function smallestBurst(required: Float64Array, maxClients: number): number {
  return required.toSorted((a, b) => b - a)[maxClients] ?? 0;
}

export function findBurst(requests: GroupedRequests, question: BurstQuestion, isExact: boolean): BurstSearch {
  const { rate, per, maxClients } = question;
  const timings: ReplayTiming[] = isExact ? ['milliseconds'] : ['as-logged', 'evenly-spread'];
  const required = timings.map((timing) => requiredBursts(requests, rate, per, timing));
  const bursts = required.map((needs) => smallestBurst(needs, maxClients));
  const chartEnd = Math.max(5, Math.ceil(Math.max(...bursts) * 1.25));

  return {
    question,
    clientCount: requests.starts.filter((start, i) => i > 0 && start > requests.starts[i - 1]).length,
    answers: timings.map((timing, i) => ({ timing, burst: bursts[i], steps: stepsOf(required[i], chartEnd) })),
    rows: tableBursts(required, bursts).map((burst) => ({
      burst,
      blockedClients: required.map((needs) => blockedClientsAt(needs, burst)),
    })),
    chartEnd,
  };
}

/** 0, 1, 2, 5, 10, 20, 50, ... up to the first burst that blocks nobody, each answer, and the burst just below it. */
function tableBursts(required: Float64Array[], answers: number[]): number[] {
  const blocksNobody = required.map((needs) => smallestBurst(needs, 0));
  const last = Math.max(...blocksNobody);
  const bursts = new Set([0, ...blocksNobody, ...answers, ...answers.filter((burst) => burst > 0).map((burst) => burst - 1)]);
  for (let power = 1; power < last; power *= 10) {
    for (const round of [power, 2 * power, 5 * power]) if (round < last) bursts.add(round);
  }
  return [...bursts].sort((a, b) => a - b);
}

function stepsOf(required: Float64Array, end: number): [number, number][] {
  const needs = required.toSorted();
  const steps: [number, number][] = [[0, blockedClientsAt(required, 0)]];
  needs.forEach((burst, i) => {
    const isLastOfItsKind = needs[i + 1] !== burst;
    if (burst > 0 && burst <= end && isLastOfItsKind) steps.push([burst, needs.length - 1 - i]);
  });
  return steps;
}
