import type { Rule } from '../engine/limiters.ts';
import type { ReplayTiming } from '../engine/timing.ts';
import type { LogFormat } from '../parser/parsed-line.ts';

export const TIMING_NAMES: Record<ReplayTiming, string> = {
  'as-logged': 'As logged',
  'evenly-spread': 'Evenly spread',
  milliseconds: 'From the log',
};

export const FORMAT_NAMES: Record<LogFormat, string> = {
  common: 'Common Log Format',
  combined: 'combined',
  vhost_combined: 'Apache vhost_combined',
  nginx_json: 'nginx JSON',
  caddy_json: 'Caddy JSON',
  aws_alb: 'AWS ALB',
};

export const formatCount = (value: number) => value.toLocaleString('en-US');

/** "1 client", "2 clients" */
export const formatNoun = (value: number, noun: string, plural = `${noun}s`) => `${formatCount(value)} ${value === 1 ? noun : plural}`;

/** "2000-01-01 00:30:05" in the log's own offset. The browser's time zone is never used. */
export function formatTime(utcMs: number, offsetMinutes: number): string {
  return new Date(utcMs + offsetMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

export function formatOffset(offsetMinutes: number): string {
  const minutes = Math.abs(offsetMinutes);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `UTC${offsetMinutes < 0 ? '-' : '+'}${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
}

/** A percentage that never hides a few requests behind "0%", or a few exceptions behind "100%". */
export function formatShare(part: number, whole: number): string {
  if (part === 0) return '0%';
  if (part === whole) return '100%';
  const percent = (part / whole) * 100;
  if (percent < 0.1) return '<0.1%';
  if (percent > 99.9) return '>99.9%';
  return `${percent.toFixed(1)}%`;
}

/** "4 to 599", for two estimates of the same thing. */
export function formatRange(a: number, b: number, format: (value: number) => string = formatCount): string {
  const low = format(Math.min(a, b));
  const high = format(Math.max(a, b));
  return low === high ? low : `${low} to ${high}`;
}

export function formatDuration(ms: number): string {
  const units: [string, number][] = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1000]];
  const [name, size] = units.find(([, unitMs]) => ms % unitMs === 0) ?? ['second', 1000];
  return formatNoun(ms / size, name);
}

export function describeRule(rule: Rule): string {
  switch (rule.kind) {
    case 'nginx': {
      const burst = rule.burst > 0 ? ` burst=${rule.burst}` : '';
      return `nginx limit_req, ${rule.rate}r/${rule.per === 'second' ? 's' : 'm'}${burst}${rule.nodelay ? ' nodelay' : ''}`;
    }
    case 'token-bucket':
      return `Token bucket, capacity ${rule.capacity}, refill ${rule.refillTokens} per ${rule.refillSeconds} s`;
    case 'fixed-window':
      return `Fixed window, ${rule.limit} per ${rule.windowSeconds} s`;
    case 'sliding-window':
      return `Sliding window, ${rule.limit} per ${rule.windowSeconds} s`;
  }
}
