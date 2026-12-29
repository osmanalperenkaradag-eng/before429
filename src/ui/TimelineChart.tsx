import { useState } from 'react';
import type { Timeline } from '../engine/timeline.ts';
import { formatCount, formatDuration, formatTime } from './format.ts';

const HEIGHT = 160;

// Bottom to top. Class names carry the colours.
const SERIES = [
  { key: 'allowed', label: 'Allowed' },
  { key: 'delayed', label: 'Delayed' },
  { key: 'blocked', label: 'Blocked' },
] as const;

interface Props {
  timeline: Timeline;
  offsetMinutes: number;
  name: string;
}

export function TimelineChart({ timeline, offsetMinutes, name }: Props) {
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  const { startMs, bucketMs, allowed, delayed, blocked } = timeline;
  const count = allowed.length;
  const series = SERIES.filter(({ key }) => key !== 'delayed' || delayed.some((n) => n > 0));

  const bucketTotal = (i: number) => allowed[i] + delayed[i] + blocked[i];
  // Every request is in the chart whatever the rule decides, so two rules always get the same scale.
  const highest = Math.max(1, ...allowed.map((_, i) => bucketTotal(i)));
  const timeOf = (i: number) => formatTime(startMs + i * bucketMs, offsetMinutes);
  const describeBucket = (i: number) =>
    `${timeOf(i)}: ${series.map(({ key, label }) => `${label.toLowerCase()} ${formatCount(timeline[key][i])}`).join(', ')}`;

  return (
    <figure>
      <figcaption>
        <strong>Requests per {formatDuration(bucketMs)}</strong>
        <span className="legend">
          {series.map(({ key, label }) => (
            <span key={key}>
              <span className={`swatch ${key}`} aria-hidden="true" /> {label}
            </span>
          ))}
        </span>
      </figcaption>
      <div className="axis">{formatCount(highest)}</div>
      <svg
        viewBox={`0 0 ${count} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Requests over time, ${name}. The table below has the same numbers.`}
        onPointerLeave={() => setPointedAt(null)}
      >
        {allowed.map((_, i) => {
          let top = HEIGHT;
          return (
            <g key={i} onPointerEnter={() => setPointedAt(i)}>
              <rect className="hover-area" x={i} y={0} width={1} height={HEIGHT} />
              {series.map(({ key }) => {
                const height = (timeline[key][i] / highest) * HEIGHT;
                top -= height;
                return <rect key={key} className={key} x={i + 0.1} y={top} width={0.8} height={height} />;
              })}
            </g>
          );
        })}
      </svg>
      <div className="axis ends">
        <span>{timeOf(0)}</span>
        <span>{timeOf(count - 1)}</span>
      </div>
      <p className="help readout">{pointedAt === null ? 'Point at a bar to read its numbers.' : describeBucket(pointedAt)}</p>
      <details>
        <summary>Show these numbers as a table</summary>
        <div className="table-scroll tall" tabIndex={0} role="region" aria-label={`Requests over time, ${name}`}>
          <table>
            <thead>
              <tr>
                <th scope="col">From</th>
                {series.map(({ key, label }) => (
                  <th key={key} scope="col" className="number">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allowed.map((_, i) => (
                <tr key={i}>
                  <th scope="row">{timeOf(i)}</th>
                  {series.map(({ key }) => (
                    <td key={key} className="number">{formatCount(timeline[key][i])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
