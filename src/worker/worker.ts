// Runs off the page's main thread, so the page stays usable while a big log is read.
// One worker handles one file: it reads it once, then replays any number of rules on it.
import { findBurst } from '../engine/burst-finder.ts';
import { proxyHint } from '../engine/hints.ts';
import { applyPathFilter, type PathFilter } from '../engine/path-filter.ts';
import { buildReports } from '../engine/report.ts';
import { hasMilliseconds, type ParsedLog, readLog } from '../parser/read-log.ts';
import type { FromWorker, ToWorker } from './messages.ts';

let log: ParsedLog | null = null;
/** The last filtered requests, kept because several runs often use the same filter. */
let filtered: { key: string; result: ReturnType<typeof applyPathFilter> } | null = null;

function requestsIn(log: ParsedLog, filter: PathFilter) {
  const key = JSON.stringify(filter);
  if (filtered?.key !== key) filtered = { key, result: applyPathFilter(log, filter) };
  return filtered.result;
}

const send = (message: FromWorker) => self.postMessage(message);

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  const startedAt = performance.now();
  try {
    if (message.type === 'load') {
      const { file, clientSource } = message;
      log = await readLog(file, { clientSource, onProgress: (bytesRead) => send({ type: 'progress', bytesRead }) });
      send({
        type: 'loaded',
        summary: log.summary,
        clientCount: log.clients.length,
        proxyHint: proxyHint(log.clients),
        elapsedMs: performance.now() - startedAt,
      });
    } else if (log && message.type === 'find-burst') {
      const { question, filter } = message;
      const { requests, counts } = requestsIn(log, filter);
      send({ type: 'burst', search: findBurst(requests, question, hasMilliseconds(log.summary)), filter, counts });
    } else if (log && message.type === 'run') {
      const { rules, timing, filter } = message;
      const { requests, counts } = requestsIn(log, filter);
      const results = buildReports(log, rules, timing, requests);
      send({ type: 'results', results, filter, counts, elapsedMs: performance.now() - startedAt });
    }
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
