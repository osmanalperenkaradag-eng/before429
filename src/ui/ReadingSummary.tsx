import type { ClientSource } from '../parser/forwarded-for.ts';
import type { LogFormat } from '../parser/parsed-line.ts';
import { hasMilliseconds } from '../parser/read-log.ts';
import { ClientChoice } from './ClientChoice.tsx';
import { FORMAT_NAMES, formatCount, formatNoun, formatOffset, formatShare, formatTime } from './format.ts';
import type { LoadedLog } from './use-log-worker.ts';

interface Props {
  log: LoadedLog;
  onClientSource: (source: ClientSource) => void;
}

export function ReadingSummary({ log, onClientSource }: Props) {
  const { summary, clientCount, fileName, elapsedMs, clientSource, proxyHint } = log;
  const { badLines, badSamples, blankLines, backwardsLines, totalLines, offsetMinutes } = summary;

  return (
    <section aria-labelledby="summary-title">
      <h2 id="summary-title" tabIndex={-1}>2. What was read</h2>
      <p data-read-ms={elapsedMs}>
        <strong>{fileName}</strong>: {formatNoun(summary.requests, 'request')} from {formatNoun(clientCount, 'client')},
        read in {(elapsedMs / 1000).toFixed(2)} s.
      </p>
      {summary.requests === 0 && (
        <p className="message error">
          No readable requests. See “Supported formats” above. {badLines > 0 && 'The first lines are listed below.'}
        </p>
      )}
      <ul>
        {summary.requests > 0 && (
          <li>
            Format:{' '}
            {Object.entries(summary.formats)
              .map(([format, count]) => `${FORMAT_NAMES[format as LogFormat]} (${formatNoun(count, 'request')})`)
              .join(', ')}
            .
          </li>
        )}
        {clientSource.kind === 'forwarded-for' && (
          <li>
            Clients are taken from X-Forwarded-For, with {formatNoun(clientSource.trustedProxies, 'trusted proxy', 'trusted proxies')}.{' '}
            {summary.clientFallbacks > 0
              ? `${formatNoun(summary.clientFallbacks, 'request')} had no usable address at that place, so the first field was used.`
              : 'Every request had an address at that place.'}
          </li>
        )}
        {summary.requests > 0 && (
          <li>
            From {formatTime(summary.firstMs, offsetMinutes)} to {formatTime(summary.lastMs, offsetMinutes)}. Times are
            shown in {formatOffset(offsetMinutes)}, the offset of the first valid line.
          </li>
        )}
        {summary.requests > 0 && (
          <li>
            {hasMilliseconds(summary)
              ? 'Every request has its arrival time in milliseconds, so nothing has to be estimated.'
              : summary.millisecondLines > 0
                ? `Only ${formatCount(summary.millisecondLines)} of ${formatCount(summary.requests)} requests have milliseconds, so all are treated as whole seconds. For one result instead of two estimates, use only the part of the log written after the format changed.`
                : 'Times are whole seconds, so results are two estimates.'}
          </li>
        )}
        <li>
          Bad lines: {formatCount(badLines)} of {formatCount(totalLines)} ({formatShare(badLines, totalLines)}). They are
          left out of the results.
        </li>
        {blankLines > 0 && <li>Blank lines: {formatCount(blankLines)}.</li>}
        {backwardsLines > 0 && (
          <li>
            Lines earlier than the line before them: {formatCount(backwardsLines)}. Each client's requests were sorted
            by time.{summary.millisecondLines > 0 && ' This is normal here: servers write a line when a request finishes, not when it arrives.'}
          </li>
        )}
        {summary.requests > 0 && !summary.hasUserAgents && (
          <li>This log has no user agents, so hints based on them are not available.</li>
        )}
      </ul>
      {proxyHint && (
        <p>
          <strong>Hint:</strong> {proxyHint} This changes no result.
        </p>
      )}
      {summary.forwardedForExample !== null && (
        <ClientChoice
          example={summary.forwardedForExample}
          lines={summary.forwardedForLines}
          current={clientSource}
          onChoose={onClientSource}
        />
      )}
      {badLines > 0 && (
        <details>
          <summary>
            Show {badSamples.length < badLines ? `the first ${badSamples.length} bad lines` : 'the bad lines'}
          </summary>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Bad lines">
            <table>
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Text</th>
                </tr>
              </thead>
              <tbody>
                {badSamples.map((bad) => (
                  <tr key={bad.lineNumber}>
                    <td className="number">{formatCount(bad.lineNumber)}</td>
                    <td>{bad.reason}</td>
                    <td>
                      <code>{bad.text}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
