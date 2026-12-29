import { useLayoutEffect, useRef, useState } from 'react';
import type { BurstQuestion } from '../engine/burst-finder.ts';
import type { Rule } from '../engine/limiters.ts';
import { parsePrefixes, type PathFilter } from '../engine/path-filter.ts';
import type { Timing } from '../engine/timing.ts';
import type { ClientSource } from '../parser/forwarded-for.ts';
import { hasMilliseconds } from '../parser/read-log.ts';
import { generateLog, generatePreciseLog } from '../sample/generate-log.ts';
import { BurstPanel } from './BurstPanel.tsx';
import { formatNoun, formatRange, TIMING_NAMES } from './format.ts';
import { KnownLimits } from './KnownLimits.tsx';
import { LoadPanel } from './LoadPanel.tsx';
import type { PathFilterDraft } from './PathFilterFields.tsx';
import { ReadingSummary } from './ReadingSummary.tsx';
import { ResultsPanel } from './ResultsPanel.tsx';
import { DEFAULT_DRAFT, draftToRule, type RuleDraft } from './rule-draft.ts';
import { RulesPanel } from './RulesPanel.tsx';
import { useLogWorker } from './use-log-worker.ts';

const SAMPLE_LINES = 20_000;

export function App() {
  const logWorker = useLogWorker();
  const { log, run, isRunning, search, isSearching, load, readAgain, cancel, runRules, searchBurst } = logWorker;
  const [draftA, setDraftA] = useState<RuleDraft>(DEFAULT_DRAFT);
  const [draftB, setDraftB] = useState<RuleDraft>({ ...DEFAULT_DRAFT, kind: 'fixed-window' });
  const [isComparing, setIsComparing] = useState(false);
  const [timing, setTiming] = useState<Timing>('as-logged');
  const [paths, setPaths] = useState<PathFilterDraft>({ include: '', exclude: '' });
  const [lastRequest, setLastRequest] = useState('');

  const drafts = isComparing ? [draftA, draftB] : [draftA];
  const parsed = drafts.map(draftToRule);
  const { filter, errors: pathErrors } = draftToFilter(paths);
  // The results belong to the request that was last run. Anything else in the form is newer.
  const request = JSON.stringify([parsed.map(({ rule }) => rule), timing, filter]);
  const isOutdated = run !== null && !isRunning && request !== lastRequest;

  function handleRun() {
    const rules = parsed.map(({ rule }) => rule);
    if (rules.some((rule) => rule === null) || filter === null) {
      document.querySelector<HTMLElement>('#rule-form [aria-invalid="true"]')?.focus();
      return;
    }
    setLastRequest(request);
    runRules(rules as Rule[], timing, filter);
  }

  function handleFindBurst(question: BurstQuestion) {
    if (filter) searchBurst(question, filter);
    else document.querySelector<HTMLElement>('#rule-form textarea[aria-invalid="true"]')?.focus();
  }

  /** Fills in the rule but does not run it, so that the user can check the number with a full replay. */
  function useBurst({ rate, per }: BurstQuestion, burst: number) {
    setDraftA({ ...draftA, kind: 'nginx', rate: String(rate), per, burst: String(burst) });
    document.getElementById('rules-title')?.focus();
  }

  // The button that was pressed disappears while the file is read again. Without this, keyboard users
  // would start from the top of the page.
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (log.status !== 'ready' || !returnFocus.current) return;
    returnFocus.current = false;
    document.getElementById('summary-title')?.focus();
  }, [log.status]);

  function handleClientSource(source: ClientSource) {
    returnFocus.current = true;
    readAgain(source);
  }

  function loadSample() {
    load(new Blob([[...generateLog(SAMPLE_LINES, 1)].join('\n')]), 'Synthetic sample data');
  }

  function loadPreciseSample() {
    load(new Blob([generatePreciseLog(SAMPLE_LINES, 1).join('\n')]), 'Synthetic sample with milliseconds');
  }

  return (
    // The whole page accepts a drop, so a near miss does not make the browser open the log.
    <div
      className="page"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const file = event.dataTransfer.files[0];
        if (file) load(file, file.name);
      }}
    >
      <header>
        <h1>Before429</h1>
        <p className="lead">
          See which clients a rate limit would have blocked, using your own access log, before the rule goes live.
        </p>
      </header>
      <main>
        <LoadPanel log={log} onFile={(file) => load(file, file.name)} onSample={loadSample} onPreciseSample={loadPreciseSample} onCancel={cancel} />
        {log.status === 'ready' && <ReadingSummary log={log} onClientSource={handleClientSource} />}
        {log.status === 'ready' && log.summary.requests > 0 && (
          <RulesPanel
            draftA={draftA}
            draftB={draftB}
            errorsA={parsed[0].errors}
            errorsB={parsed[1]?.errors ?? {}}
            isComparing={isComparing}
            timing={timing}
            paths={paths}
            pathErrors={pathErrors}
            needsTiming={!hasMilliseconds(log.summary)}
            isRunning={isRunning}
            onChangeA={setDraftA}
            onChangeB={setDraftB}
            onCompare={setIsComparing}
            onTiming={setTiming}
            onPaths={setPaths}
            onRun={handleRun}
          />
        )}
        {log.status === 'ready' && run && <ResultsPanel run={run} log={log} isOutdated={isOutdated} />}
        {log.status === 'ready' && log.summary.requests > 0 && (
          <BurstPanel
            search={search}
            currentFilter={filter && JSON.stringify(filter)}
            isSearching={isSearching}
            onFind={handleFindBurst}
            onUse={useBurst}
          />
        )}
        <KnownLimits />
      </main>
      <p role="status" className="visually-hidden">
        {announcement(logWorker)}
      </p>
    </div>
  );
}

function draftToFilter(draft: PathFilterDraft): { filter: PathFilter | null; errors: Partial<PathFilterDraft> } {
  const include = parsePrefixes(draft.include);
  const exclude = parsePrefixes(draft.exclude);
  if ('prefixes' in include && 'prefixes' in exclude) {
    return { filter: { include: include.prefixes, exclude: exclude.prefixes }, errors: {} };
  }
  return {
    filter: null,
    errors: { ...('error' in include && { include: include.error }), ...('error' in exclude && { exclude: exclude.error }) },
  };
}

/** The short text a screen reader hears when something finishes. */
function announcement({ log, run, isRunning, search, isSearching, lastFinished }: ReturnType<typeof useLogWorker>): string {
  if (log.status === 'reading') return `Reading ${log.fileName}.`;
  if (log.status === 'failed') return `Could not read the file. ${log.message}`;
  if (log.status === 'empty') return '';
  if (isRunning || isSearching) return 'Running.';
  if (search && lastFinished === 'search') {
    if (search.counts.kept === 0) return 'No request is in the path filter.';
    return `Smallest burst for this log: ${search.search.answers.map(({ timing, burst }) => `${burst}, ${TIMING_NAMES[timing].toLowerCase()}`).join('; ')}.`;
  }
  if (run) {
    if (run.counts.kept === 0) return 'No request is in the path filter.';
    const names = ['Rule A', 'Rule B'];
    return run.results.reports
      .map((r, i) => {
        if (!r.estimates) {
          return `${names[i]}: ${formatNoun(r.blockedClients, 'client')} and ${formatNoun(r.blocked, 'request')} blocked.`;
        }
        const { 'as-logged': a, 'evenly-spread': b } = r.estimates;
        return `${names[i]}: estimated ${formatRange(a.blockedClients, b.blockedClients)} clients and ${formatRange(a.blocked, b.blocked)} requests blocked.`;
      })
      .join(' ');
  }
  return `File read. ${formatNoun(log.summary.requests, 'request')}, ${formatNoun(log.summary.badLines, 'bad line')}.`;
}
