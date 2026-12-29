import { type Estimates, estimatesDisagree, type RuleReport } from '../engine/report.ts';
import { planLocations } from '../engine/locations.ts';
import { isActive, type PathFilter } from '../engine/path-filter.ts';
import type { ReplayTiming } from '../engine/timing.ts';
import { nginxConfigFor } from '../engine/nginx-config.ts';
import type { ClientSource } from '../parser/forwarded-for.ts';
import { describeRule, formatCount, formatRange, formatShare, TIMING_NAMES } from './format.ts';
import { FilterCount } from './FilterCount.tsx';
import { TimelineChart } from './TimelineChart.tsx';
import type { FinishedRun, LoadedLog } from './use-log-worker.ts';

interface Props {
  run: FinishedRun;
  log: LoadedLog;
  isOutdated: boolean;
}

export function ResultsPanel({ run, log, isOutdated }: Props) {
  const { reports, comparison } = run.results;
  const names = comparison ? ['Rule A', 'Rule B'] : ['Rule'];
  const isFiltered = isActive(run.filter);
  const isEmpty = run.counts.kept === 0;
  const layout = comparison ? 'side-by-side' : undefined;

  return (
    <>
      <section aria-labelledby="results-title">
        <h2 id="results-title">4. Result</h2>
        {isOutdated && (
          <p className="message warning">Out of date: the form has changed since this run. Press Run to update.</p>
        )}
        <p data-replay-ms={run.elapsedMs}>
          A replay of the past, not a forecast. Computed in {run.elapsedMs.toFixed(0)} ms.
        </p>
        {isFiltered && <FilterCount counts={run.counts} />}
        {comparison && !isEmpty && (
          <p>
            Clients blocked only by rule A: <strong>{formatCount(comparison.onlyA)}</strong>. Only by rule B:{' '}
            <strong>{formatCount(comparison.onlyB)}</strong>. By both: <strong>{formatCount(comparison.both)}</strong>.
            {reports[0].estimates && ` These three use only the “${TIMING_NAMES[reports[0].timing].toLowerCase()}” timing.`}
          </p>
        )}
        {!isEmpty && (
          <div className={layout}>
            {reports.map((report, i) => (
              <RuleResult
                key={names[i]}
                name={names[i]}
                report={report}
                offsetMinutes={log.summary.offsetMinutes}
                isFiltered={isFiltered}
              />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="config-title">
        <h2 id="config-title">5. nginx config</h2>
        <div className={layout}>
          {reports.map((report, i) => (
            <Config key={names[i]} name={names[i]} report={report} filter={run.filter} clientSource={log.clientSource} />
          ))}
        </div>
      </section>
    </>
  );
}

interface RuleResultProps {
  name: string;
  report: RuleReport;
  offsetMinutes: number;
  isFiltered: boolean;
}

function RuleResult({ name, report, offsetMinutes, isFiltered }: RuleResultProps) {
  const { rule, timing, total, blocked, delayed, blockedClients, clientCount, estimates, topClients } = report;
  const timingName = TIMING_NAMES[timing].toLowerCase();
  // The chosen timing first, because the table is sorted by it.
  const timings: ReplayTiming[] = !estimates ? ['milliseconds'] : timing === 'as-logged' ? ['as-logged', 'evenly-spread'] : ['evenly-spread', 'as-logged'];
  return (
    <article>
      <h3>
        {name}: {describeRule(rule)}
      </h3>
      <dl className="figures">
        {estimates ? (
          <>
            <Figure label="Clients blocked, estimated" values={bothOf(estimates, 'blockedClients')} whole={clientCount} />
            <Figure label="Requests blocked, estimated" values={bothOf(estimates, 'blocked')} whole={total} />
          </>
        ) : (
          <>
            <Figure label="Clients blocked" values={[blockedClients]} whole={clientCount} />
            <Figure label="Requests blocked" values={[blocked]} whole={total} />
          </>
        )}
        {rule.kind === 'nginx' && !rule.nodelay && (
          <Figure label={`Requests delayed, not blocked${estimates ? `, ${timingName}` : ''}`} values={[delayed]} whole={total} />
        )}
      </dl>

      {estimates && estimatesDisagree(estimates) && (
        <p className="message warning">
          The two estimates are far apart, so this log cannot tell what this rule would do. Do not decide from either
          number. Log milliseconds (see “Access log” above)
          {rule.kind === 'nginx' && rule.burst === 0 ? ', or try a rule with a burst.' : '.'}
        </p>
      )}

      {estimates && (
        <table>
          <caption>Two estimates. The true number can be outside them.</caption>
          <thead>
            <tr>
              <th scope="col">Timing</th>
              <th scope="col" className="number">Clients blocked</th>
              <th scope="col" className="number">Requests blocked</th>
            </tr>
          </thead>
          <tbody>
            {(['as-logged', 'evenly-spread'] as const).map((row) => (
              <tr key={row}>
                <th scope="row">
                  {TIMING_NAMES[row]}
                  {row === timing && ' (used below)'}
                </th>
                <td className="number">{formatCount(estimates[row].blockedClients)}</td>
                <td className="number">{formatCount(estimates[row].blocked)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <TimelineChart timeline={report.timeline} offsetMinutes={offsetMinutes} name={name} />

      <h4>Most affected clients</h4>
      {topClients.length === 0 ? (
        <p>No client was blocked{estimates && ` with the “${timingName}” timing`}.</p>
      ) : (
        <>
          <p className="help">
            {blockedClients > topClients.length && `The first ${topClients.length} of ${formatCount(blockedClients)}${estimates ? ` with the “${timingName}” timing` : ''}. `}
            Hints are clues with a reason. They do not show who or what a client is.
            {isFiltered && ' They look at all requests of a client, not only those in the path filter.'}
          </p>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`Most affected clients, ${name}`}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Client</th>
                  <th scope="col" className="number">Requests</th>
                  {timings.map((column) => (
                    <th key={column} scope="col" className="number">
                      Blocked{estimates && `, ${TIMING_NAMES[column].toLowerCase()}`}
                    </th>
                  ))}
                  <th scope="col">Hints</th>
                </tr>
              </thead>
              <tbody>
                {topClients.map((client) => (
                  <tr key={client.name}>
                    <th scope="row" className="client">{client.name}</th>
                    <td className="number">{formatCount(client.requests)}</td>
                    {timings.map((column) => (
                      <td key={column} className="number">{formatCount(client.blocked[column] ?? 0)}</td>
                    ))}
                    <td className="hints">{client.hints.length > 0 ? client.hints.join(' ') : 'None'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </article>
  );
}

const bothOf = (estimates: Estimates, key: 'blocked' | 'blockedClients') => [
  estimates['as-logged'][key],
  estimates['evenly-spread'][key],
];

/** One number, or a range for two estimates. */
function Figure({ label, values, whole }: { label: string; values: number[]; whole: number }) {
  const range = (format: (value: number) => string) => formatRange(values[0], values.at(-1)!, format);
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>{range(formatCount)}</strong> of {formatCount(whole)} ({range((value) => formatShare(value, whole))})
      </dd>
    </div>
  );
}

interface ConfigProps {
  name: string;
  report: RuleReport;
  filter: PathFilter;
  clientSource: ClientSource;
}

function Config({ name, report, filter, clientSource }: ConfigProps) {
  const locations = isActive(filter) ? planLocations(filter) : undefined;
  if (locations && 'problem' in locations) {
    return (
      <article>
        <h3>{name}: no config</h3>
        <p>{locations.problem}</p>
      </article>
    );
  }
  const { text, exact, notes } = nginxConfigFor(report.rule, report.clientCount, { clientSource, locations });
  return (
    <article>
      <h3>
        {name}: {exact ? 'same decisions as this rule' : 'an approximation'}
      </h3>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {locations && (
        <>
          <p>The location blocks match exactly the paths of your filter. nginx can still decide differently if:</p>
          <ul>
            <li>your own file has a regular expression location, or a longer prefix, that also matches</li>
            <li><code>index</code>, <code>try_files</code> or a rewrite moves a request to another location</li>
          </ul>
          <p>
            A new block does not take over <code>proxy_pass</code> from another one. If you already have a location for
            a prefix, put the lines there.
          </p>
        </>
      )}
      <pre tabIndex={0} aria-label={`nginx config, ${name}`}>{text}</pre>
    </article>
  );
}
