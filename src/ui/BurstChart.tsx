import { useState } from 'react';
import type { BurstSearch } from '../engine/burst-finder.ts';
import { formatCount, formatNoun, TIMING_NAMES } from './format.ts';

const HEIGHT = 160;

/** Blocked clients for every burst, drawn as steps. The lines differ in dash as well as colour. */
export function BurstChart({ search }: { search: BurstSearch }) {
  const { answers, chartEnd } = search;
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  const highest = Math.max(1, ...answers.map(({ steps }) => steps[0][1]));
  const yOf = (count: number) => HEIGHT - (count / highest) * HEIGHT;
  const countAt = (steps: [number, number][], burst: number) => steps.findLast(([from]) => from <= burst)![1];

  return (
    <figure>
      <figcaption>
        <strong>Clients blocked for each burst</strong>
        <span className="legend">
          {answers.map(({ timing }) => (
            <span key={timing}>
              <svg className="line-key" viewBox="0 0 24 4" aria-hidden="true">
                <path className={`burst-line ${timing}`} d="M0 2 H24" />
              </svg>{' '}
              {TIMING_NAMES[timing]}
            </span>
          ))}
        </span>
      </figcaption>
      <div className="axis">{formatNoun(highest, 'client')}</div>
      <svg
        className="burst-chart"
        viewBox={`0 0 ${chartEnd} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Clients blocked for each burst. The table below has the numbers."
        onPointerMove={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          setPointedAt(Math.min(chartEnd, Math.max(0, Math.floor(((event.clientX - left) / width) * chartEnd))));
        }}
        onPointerLeave={() => setPointedAt(null)}
      >
        {pointedAt !== null && <path className="crosshair" d={`M${pointedAt} 0 V${HEIGHT}`} />}
        {answers.map(({ timing, steps }) => (
          <path
            key={timing}
            className={`burst-line ${timing}`}
            d={`M0 ${yOf(steps[0][1])} ${steps.slice(1).map(([burst, count]) => `H${burst} V${yOf(count)}`).join(' ')} H${chartEnd}`}
          />
        ))}
      </svg>
      <div className="axis ends">
        <span>burst 0</span>
        <span>burst {formatCount(chartEnd)}</span>
      </div>
      {answers.map(({ timing, burst }) => {
        const share = burst / chartEnd;
        return (
          <div key={timing} className="axis answer-mark">
            <span className={share > 0.5 ? 'before' : undefined} style={{ left: `${share * 100}%` }}>
              {share > 0.5 ? `${TIMING_NAMES[timing]}: ${formatCount(burst)} ▲` : `▲ ${TIMING_NAMES[timing]}: ${formatCount(burst)}`}
            </span>
          </div>
        );
      })}
      <p className="help readout">
        {pointedAt === null
          ? 'Point at the chart to read its numbers.'
          : `Burst ${formatCount(pointedAt)}: ${answers.map(({ timing, steps }) => `${formatNoun(countAt(steps, pointedAt), 'client')} blocked${answers.length > 1 ? `, ${TIMING_NAMES[timing].toLowerCase()}` : ''}`).join('; ')}`}
      </p>
    </figure>
  );
}
