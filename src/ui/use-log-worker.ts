import { useEffect, useRef, useState } from 'react';
import type { BurstQuestion, BurstSearch } from '../engine/burst-finder.ts';
import type { Rule } from '../engine/limiters.ts';
import type { FilterCounts, PathFilter } from '../engine/path-filter.ts';
import type { Results } from '../engine/report.ts';
import type { Timing } from '../engine/timing.ts';
import type { ClientSource } from '../parser/forwarded-for.ts';
import type { ReadSummary } from '../parser/read-log.ts';
import type { FromWorker, ToWorker } from '../worker/messages.ts';
// `inline` builds the worker into a blob, so that it inherits the page's security policy.
import LogWorker from '../worker/worker.ts?worker&inline';

export interface LoadedLog {
  fileName: string;
  summary: ReadSummary;
  clientCount: number;
  proxyHint: string | null;
  clientSource: ClientSource;
  elapsedMs: number;
}

export type LogState =
  | { status: 'empty' }
  | { status: 'reading'; fileName: string; bytesRead: number; totalBytes: number }
  | { status: 'failed'; message: string }
  | ({ status: 'ready' } & LoadedLog);

export interface FinishedRun {
  results: Results;
  filter: PathFilter;
  counts: FilterCounts;
  elapsedMs: number;
}

export interface FinishedSearch {
  search: BurstSearch;
  filter: PathFilter;
  counts: FilterCounts;
}

const FIRST_FIELD: ClientSource = { kind: 'first-field' };

/** Owns the worker. A new file, or Cancel, throws the old worker away and starts again. */
export function useLogWorker() {
  const workerRef = useRef<Worker | null>(null);
  const fileRef = useRef<{ file: Blob; fileName: string } | null>(null);
  const [log, setLog] = useState<LogState>({ status: 'empty' });
  const [run, setRun] = useState<FinishedRun | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [search, setSearch] = useState<FinishedSearch | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [lastFinished, setLastFinished] = useState<'run' | 'search'>('run');

  function reset() {
    workerRef.current?.terminate();
    workerRef.current = null;
    setLog({ status: 'empty' });
    setRun(null);
    setIsRunning(false);
    setSearch(null);
    setIsSearching(false);
  }

  function load(file: Blob, fileName: string, clientSource: ClientSource = FIRST_FIELD) {
    reset();
    fileRef.current = { file, fileName };
    const worker = new LogWorker();
    workerRef.current = worker;
    setLog({ status: 'reading', fileName, bytesRead: 0, totalBytes: file.size });

    const fail = (message: string) => {
      reset();
      setLog({ status: 'failed', message });
    };

    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      if (workerRef.current !== worker) return; // A late answer about an earlier file.
      const message = event.data;
      switch (message.type) {
        case 'progress':
          setLog({ status: 'reading', fileName, bytesRead: message.bytesRead, totalBytes: file.size });
          break;
        case 'loaded':
          setLog({ status: 'ready', fileName, clientSource, ...message });
          break;
        case 'results':
          setRun(message);
          setIsRunning(false);
          setLastFinished('run');
          break;
        case 'burst':
          setSearch(message);
          setIsSearching(false);
          setLastFinished('search');
          break;
        case 'error':
          fail(message.message);
      }
    };
    worker.onerror = (event) => {
      if (workerRef.current === worker) fail(event.message || 'The worker stopped, possibly out of memory.');
    };
    post(worker, { type: 'load', file, clientSource });
  }

  /** Reads the same file once more, because the client address is not kept for every way to choose it. */
  function readAgain(clientSource: ClientSource) {
    if (fileRef.current) load(fileRef.current.file, fileRef.current.fileName, clientSource);
  }

  function runRules(rules: Rule[], timing: Timing, filter: PathFilter) {
    if (!workerRef.current) return;
    setIsRunning(true);
    post(workerRef.current, { type: 'run', rules, timing, filter });
  }

  function searchBurst(question: BurstQuestion, filter: PathFilter) {
    if (!workerRef.current) return;
    setIsSearching(true);
    post(workerRef.current, { type: 'find-burst', question, filter });
  }

  useEffect(() => () => workerRef.current?.terminate(), []);

  return { log, run, isRunning, search, isSearching, lastFinished, load, readAgain, cancel: reset, runRules, searchBurst };
}

function post(worker: Worker, message: ToWorker) {
  worker.postMessage(message);
}
