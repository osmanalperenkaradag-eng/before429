/**
 * Ordinary logs have whole seconds, but limits work in milliseconds. Two guesses:
 * - as-logged: all requests of a second arrive at its start. Tends to block too many.
 * - evenly-spread: a client's requests are spread over the second. Tends to block too few.
 * Neither is a strict bound.
 */
export type Timing = 'as-logged' | 'evenly-spread';

/** What a replay was based on: one of the guesses, or real times, which need no guess. */
export type ReplayTiming = Timing | 'milliseconds';

/** Moves the k-th of n requests in the same second to floor(k * 1000 / n) ms. Expects one client's sorted times. */
export function spreadWithinSeconds(times: Float64Array): Float64Array {
  const spread = new Float64Array(times.length);
  let start = 0;
  while (start < times.length) {
    let end = start;
    while (end < times.length && times[end] === times[start]) end++;
    const n = end - start;
    for (let k = 0; k < n; k++) spread[start + k] = times[start] + Math.floor((k * 1000) / n);
    start = end;
  }
  return spread;
}
