import { type ReactNode, useId, useState } from 'react';
import type { BurstQuestion, BurstSearch } from '../engine/burst-finder.ts';
import { isActive } from '../engine/path-filter.ts';
import { MAX_INPUT, parseWholeNumber } from '../engine/validate-rule.ts';
import { BurstChart } from './BurstChart.tsx';
import { FilterCount } from './FilterCount.tsx';
import { formatCount, formatNoun, TIMING_NAMES } from './format.ts';
import type { FinishedSearch } from './use-log-worker.ts';

interface Props {
  search: FinishedSearch | null;
  /** The path filter as it is in the form now. Null while it has a mistake. */
  currentFilter: string | null;
  isSearching: boolean;
  onFind: (question: BurstQuestion) => void;
  onUse: (question: BurstQuestion, burst: number) => void;
}

export function BurstPanel({ search, currentFilter, isSearching, onFind, onUse }: Props) {
  const id = useId();
  const [rate, setRate] = useState('10');
  const [per, setPer] = useState<BurstQuestion['per']>('second');
  const [maxClients, setMaxClients] = useState('0');
  const parsedRate = parseWholeNumber(rate, 1);
  const parsedMax = parseWholeNumber(maxClients, 0);

  const question =
    'value' in parsedRate && 'value' in parsedMax ? { rate: parsedRate.value, per, maxClients: parsedMax.value } : null;
  const isOutdated =
    search !== null && !isSearching &&
    JSON.stringify([question, currentFilter]) !== JSON.stringify([search.search.question, JSON.stringify(search.filter)]);

  const numberInput = (name: string, label: string, value: string, change: (text: string) => void, parsed: typeof parsedRate, help: string) => (
    <div className="field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <input
        id={`${id}-${name}`}
        inputMode="numeric"
        autoComplete="off"
        value={value}
        aria-invalid={'error' in parsed}
        aria-describedby={`${id}-${name}-help`}
        onChange={(event) => change(event.target.value)}
      />
      <p id={`${id}-${name}-help`} className={'error' in parsed ? 'help field-error' : 'help'}>
        {'error' in parsed ? `Error: ${parsed.error}` : help}
      </p>
    </div>
  );

  return (
    <section aria-labelledby="burst-title">
      <h2 id="burst-title">Find a burst for nginx</h2>
      <p>
        Choose a rate and how many clients of this log may be blocked. Before429 finds the smallest burst that is
        enough. It uses the path filter from “Rule”.
      </p>
      <form
        id="burst-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (question) onFind(question);
          else event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        }}
      >
        <fieldset>
          <legend>Your limits</legend>
          {numberInput('rate', 'Allowed rate', rate, setRate, parsedRate, 'Requests per second or minute, for each client.')}
          <div className="field">
            <label htmlFor={`${id}-per`}>Allowed rate is per</label>
            <select id={`${id}-per`} value={per} onChange={(event) => setPer(event.target.value as BurstQuestion['per'])}>
              <option value="second">second (r/s)</option>
              <option value="minute">minute (r/m)</option>
            </select>
          </div>
          {numberInput('max', 'Clients that may be blocked, at most', maxClients, setMaxClients, parsedMax, 'A client counts if at least one of its requests is blocked. Delayed requests are not blocked.')}
        </fieldset>
        <button type="submit" className="button" disabled={isSearching}>
          Find burst
        </button>
      </form>
      {isOutdated && <p className="message warning">Out of date: the form has changed. Press Find burst to update.</p>}
      {search && (
        <>
          {isActive(search.filter) && <FilterCount counts={search.counts} />}
          {search.counts.kept > 0 && <Answer search={search.search} onUse={onUse} />}
        </>
      )}
    </section>
  );
}

function Answer({ search, onUse }: { search: BurstSearch; onUse: Props['onUse'] }) {
  const { question, clientCount, answers, rows } = search;
  const rateText = `${question.rate}r/${question.per === 'second' ? 's' : 'm'}`;
  const isEstimate = answers.length > 1;
  const bursts = answers.map(({ burst }) => burst);
  const farApart = isEstimate && Math.max(...bursts) > 2 * Math.min(...bursts);
  const isAnswer = (burst: number): ReactNode => {
    const names = answers.filter((answer) => answer.burst === burst).map(({ timing }) => TIMING_NAMES[timing].toLowerCase());
    if (names.length === 0) return null;
    return isEstimate ? ` (smallest, ${names.join(' and ')})` : ' (smallest)';
  };

  return (
    <>
      <h3>Smallest burst for this log</h3>
      <p>
        At {rateText}, with at most {formatCount(question.maxClients)} of {formatNoun(clientCount, 'client')} blocked:
      </p>
      <ul className="answers">
        {answers.map(({ timing, burst }) => (
          <li key={timing}>
            {isEstimate && `${TIMING_NAMES[timing]}: `}
            {burst > MAX_INPUT ? (
              `no burst up to ${formatCount(MAX_INPUT)} is enough at this rate.`
            ) : (
              <>
                <strong>burst {formatCount(burst)}</strong>{' '}
                <button type="button" className="button secondary" onClick={() => onUse(question, burst)}>
                  Use {formatCount(burst)} in the rule
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {isEstimate && (
        <p>These are two estimates, because the log has whole seconds. The true number can be outside them.</p>
      )}
      {farApart && (
        <p className="message warning">
          The two estimates are far apart, so this log cannot tell which burst is enough. Log milliseconds (see “Access
          log” above).
        </p>
      )}
      <p>
        This only describes the past. It is not advice for an attack, and a larger burst also lets more unwanted requests
        through. Try the rule with <code>limit_req_dry_run on;</code> before it goes live.
      </p>

      <BurstChart search={search} />

      <div className="table-scroll" tabIndex={0} role="region" aria-label="Blocked clients for each burst">
        <table>
          <caption>A larger burst never blocks more clients. For the number of blocked requests that is not certain.</caption>
          <thead>
            <tr>
              <th scope="col">Burst</th>
              {answers.map(({ timing }) => (
                <th key={timing} scope="col" className="number">
                  Clients blocked{isEstimate && `, ${TIMING_NAMES[timing].toLowerCase()}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ burst, blockedClients }) => (
              <tr key={burst}>
                <th scope="row">
                  {formatCount(burst)}
                  {isAnswer(burst)}
                </th>
                {blockedClients.map((count, i) => (
                  <td key={answers[i].timing} className="number">{formatCount(count)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
