import { createLimiter, type Decision, type Rule } from '../src/engine/limiters.ts';
import { spreadWithinSeconds, type Timing } from '../src/engine/timing.ts';

export interface LoggedRequest {
  client: string;
  timeMs: number;
  /** What the real nginx decided. */
  nginx: Decision;
}

export interface Agreement {
  total: number;
  bothAllowed: number;
  bothBlocked: number;
  onlyNginx: number;
  onlyBefore429: number;
  /** Also tells allowed and delayed apart. */
  sameDecision: number;
  /** Sum over all clients of |blocked by Before429 - blocked by nginx|. The app shows counts per client. */
  clientCountError: number;
}

/** Runs logged requests through the app's own engine and compares each decision with nginx's. */
export function compareWithNginx(requests: LoggedRequest[], rule: Rule, timing: Timing): Agreement {
  const result: Agreement = {
    total: 0, bothAllowed: 0, bothBlocked: 0, onlyNginx: 0, onlyBefore429: 0, sameDecision: 0, clientCountError: 0,
  };

  for (const group of Map.groupBy(requests, (request) => request.client).values()) {
    // toSorted is stable: requests with the same time stay in log order.
    const ordered = group.toSorted((a, b) => a.timeMs - b.timeMs);
    const logged = Float64Array.from(ordered, (request) => request.timeMs);
    const times = timing === 'evenly-spread' ? spreadWithinSeconds(logged) : logged;
    const limiter = createLimiter(rule);
    let surplus = 0;

    ordered.forEach(({ nginx }, i) => {
      const ours = limiter.decide(times[i]);
      result.total++;
      if (ours === nginx) result.sameDecision++;
      if (ours === 'blocked') surplus++;
      if (nginx === 'blocked') surplus--;
      if (nginx === 'blocked') result[ours === 'blocked' ? 'bothBlocked' : 'onlyNginx']++;
      else result[ours === 'blocked' ? 'onlyBefore429' : 'bothAllowed']++;
    });
    result.clientCountError += Math.abs(surplus);
  }
  return result;
}
