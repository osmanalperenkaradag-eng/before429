import { hasMilliseconds, type ParsedLog } from '../parser/read-log.ts';
import { hintsFor } from './hints.ts';
import type { Rule } from './limiters.ts';
import { type ClientComparison, compareClients, replay, type ReplayResult } from './replay.ts';
import type { Timeline } from './timeline.ts';
import type { ReplayTiming, Timing } from './timing.ts';

const TOP_CLIENTS = 20;

export interface TopClient {
  name: string;
  /** Requests in the path filter. */
  requests: number;
  /** One number per replay: both estimates, or the single result of a log with milliseconds. */
  blocked: Partial<Record<ReplayTiming, number>>;
  /** About all of the client's requests in the file, whatever the path filter. */
  hints: string[];
}

export interface Estimate {
  blocked: number;
  blockedClients: number;
}

export type Estimates = Record<Timing, Estimate>;

/** What the page shows for one rule. Small enough to send from the worker to the page. */
export interface RuleReport {
  rule: Rule;
  /** The replay behind the totals, the order of topClients and the timeline. */
  timing: ReplayTiming;
  total: number;
  /** Clients with at least one request in the path filter. */
  clientCount: number;
  blocked: number;
  delayed: number;
  blockedClients: number;
  /** Null for a log with milliseconds: nothing had to be estimated. */
  estimates: Estimates | null;
  topClients: TopClient[];
  timeline: Timeline;
}

export interface Results {
  reports: RuleReport[];
  comparison: ClientComparison | null;
}

/** Replays one or two rules on the same log. The timing choice only matters if the log has whole seconds. */
export function buildReports(log: ParsedLog, rules: Rule[], timing: Timing, requests = log.requests): Results {
  const offset = log.summary.offsetMinutes;
  const isExact = hasMilliseconds(log.summary);
  const shown: ReplayTiming = isExact ? 'milliseconds' : timing;
  const otherTiming: Timing = timing === 'as-logged' ? 'evenly-spread' : 'as-logged';

  const requestsOf = (id: number) => requests.starts[id + 1] - requests.starts[id];
  const clientCount = log.clients.filter((_, id) => requestsOf(id) > 0).length;

  const replays = rules.map((rule) => replay(requests, rule, shown, offset));
  const reports = rules.map((rule, i) => {
    const chosen = replays[i];
    const other = isExact ? null : replay(requests, rule, otherTiming, offset);
    return {
      rule,
      timing: shown,
      total: chosen.total,
      clientCount,
      blocked: chosen.blocked,
      delayed: chosen.delayed,
      blockedClients: chosen.blockedClients,
      estimates: other && ({ [timing]: estimate(chosen), [otherTiming]: estimate(other) } as Estimates),
      topClients: topClients(log, chosen, requestsOf, (id) => ({
        [shown]: chosen.blockedByClient[id],
        ...(other && { [otherTiming]: other.blockedByClient[id] }),
      })),
      timeline: chosen.timeline,
    };
  });

  const comparison =
    replays.length === 2 ? compareClients(replays[0].blockedByClient, replays[1].blockedByClient) : null;
  return { reports, comparison };
}

function estimate({ blocked, blockedClients }: ReplayResult): Estimate {
  return { blocked, blockedClients };
}

/** True when one estimate is more than twice the other, so neither should be read as the answer. The factor is a judgement. */
export function estimatesDisagree(estimates: Estimates): boolean {
  const a = estimates['as-logged'];
  const b = estimates['evenly-spread'];
  const farApart = (x: number, y: number) => Math.max(x, y) > 2 * Math.min(x, y);
  return farApart(a.blockedClients, b.blockedClients) || farApart(a.blocked, b.blocked);
}

function topClients(
  log: ParsedLog,
  { blockedByClient }: ReplayResult,
  requestsOf: (id: number) => number,
  blockedOf: (id: number) => TopClient['blocked'],
): TopClient[] {
  return log.clients
    .map((client, id) => ({ client, id, blocked: blockedByClient[id] }))
    .filter(({ blocked }) => blocked > 0)
    .sort((a, b) => b.blocked - a.blocked || requestsOf(b.id) - requestsOf(a.id))
    .slice(0, TOP_CLIENTS)
    .map(({ client, id }) => ({
      name: client.name,
      requests: requestsOf(id),
      blocked: blockedOf(id),
      hints: hintsFor(client),
    }));
}
