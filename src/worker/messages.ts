import type { BurstQuestion, BurstSearch } from '../engine/burst-finder.ts';
import type { Rule } from '../engine/limiters.ts';
import type { FilterCounts, PathFilter } from '../engine/path-filter.ts';
import type { Results } from '../engine/report.ts';
import type { Timing } from '../engine/timing.ts';
import type { ClientSource } from '../parser/forwarded-for.ts';
import type { ReadSummary } from '../parser/read-log.ts';

export type ToWorker = 
  | { type: 'load'; file: Blob; clientSource: ClientSource }
  | { type: 'run'; rules: Rule[]; timing: Timing; filter: PathFilter }
  | { type: 'find-burst'; question: BurstQuestion; filter: PathFilter };

export type FromWorker =
  | { type: 'progress'; bytesRead: number }
  | { type: 'loaded'; summary: ReadSummary; clientCount: number; proxyHint: string | null; elapsedMs: number }
  | { type: 'results'; results: Results; filter: PathFilter; counts: FilterCounts; elapsedMs: number }
  | { type: 'burst'; search: BurstSearch; filter: PathFilter; counts: FilterCounts }
  | { type: 'error'; message: string };
