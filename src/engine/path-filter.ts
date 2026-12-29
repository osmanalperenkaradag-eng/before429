import type { GroupedRequests } from '../parser/group-by-client.ts';
import type { ParsedLog } from '../parser/read-log.ts';

/** Path prefixes, compared like an nginx prefix location. An empty `include` means every path. */
export interface PathFilter {
  include: string[];
  exclude: string[];
}

export interface FilterCounts {
  kept: number;
  total: number;
  /** Requests without a readable path, such as TLS bytes sent to a plain port. A filter leaves them out. */
  withoutPath: number;
}

export const NO_FILTER: PathFilter = { include: [], exclude: [] };
const MAX_PREFIXES = 20;

export const isActive = ({ include, exclude }: PathFilter) => include.length > 0 || exclude.length > 0;

/** Leaving out always wins. */
export function isInFilter(path: string, { include, exclude }: PathFilter): boolean {
  if (exclude.some((prefix) => path.startsWith(prefix))) return false;
  return include.length === 0 || include.some((prefix) => path.startsWith(prefix));
}

/** Keeps the requests in the filter. They stay grouped and in order, so nothing is read or sorted again. */
export function applyPathFilter(log: ParsedLog, filter: PathFilter): { requests: GroupedRequests; counts: FilterCounts } {
  const { requests, pathIds, paths, summary } = log;
  const counts = { kept: requests.times.length, total: requests.times.length, withoutPath: summary.withoutPath };
  if (!isActive(filter)) return { requests, counts };

  // Each distinct path is looked at once, not once per request.
  const isKept = paths.map((path) => path !== null && isInFilter(path, filter));
  const times = new Float64Array(requests.times.length);
  const starts = new Uint32Array(requests.starts.length);
  let kept = 0;
  for (let client = 0; client + 1 < starts.length; client++) {
    for (let i = requests.starts[client]; i < requests.starts[client + 1]; i++) {
      if (isKept[pathIds[i]]) times[kept++] = requests.times[i];
    }
    starts[client + 1] = kept;
  }
  return { requests: { times: times.subarray(0, kept), starts }, counts: { ...counts, kept } };
}

/** Reads a text area with one prefix per line. */
export function parsePrefixes(text: string): { prefixes: string[] } | { error: string } {
  const prefixes = [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line !== ''))];
  if (prefixes.length > MAX_PREFIXES) return { error: `Enter at most ${MAX_PREFIXES} prefixes.` };
  for (const prefix of prefixes) {
    if (!prefix.startsWith('/')) return { error: `“${prefix}” must start with /.` };
    if (/[?#]/.test(prefix)) return { error: `“${prefix}”: leave out the query. Only the path is compared.` };
    if (/\/\/|\/\.\.?\//.test(prefix)) return { error: `“${prefix}” would never match, because //, /./ and /../ are resolved first.` };
  }
  return { prefixes };
}
