const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 10/Oct/2000:13:55:36 -0700
const TIMESTAMP = /^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/;

// 2018-07-02T22:22:48.364000Z or 2026-03-10T08:00:01+03:00
const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export interface Timestamp {
  utcMs: number;
  offsetMinutes: number;
}

/** Reads a log time with its own UTC offset. Returns null when the date cannot exist. */
export function parseTimestamp(text: string): Timestamp | null {
  const match = TIMESTAMP.exec(text);
  if (!match) return null;

  const offset = toOffset(match[7], Number(match[8]), Number(match[9]));
  return toUtc(Number(match[3]), MONTHS.indexOf(match[2]), Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6]), offset);
}

/** Reads an ISO 8601 time. Digits after the milliseconds are cut off. */
export function parseIsoTimestamp(text: string): Timestamp | null {
  const match = ISO_TIMESTAMP.exec(text);
  if (!match) return null;
  const offset = toOffset(match[8] ?? '+', Number(match[9] ?? 0), Number(match[10] ?? 0));
  const time = toUtc(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]), offset);
  return time && { ...time, utcMs: time.utcMs + Number((match[7] ?? '').padEnd(3, '0').slice(0, 3)) };
}

/** Minutes east of UTC, or null if no place on earth has this offset. */
function toOffset(sign: string, hours: number, minutes: number): number | null {
  return hours > 14 || minutes > 59 ? null : (sign === '-' ? -1 : 1) * (hours * 60 + minutes);
}

/** The month starts at 0. */
function toUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, offsetMinutes: number | null): Timestamp | null {
  if (month < 0 || month > 11 || hour > 23 || minute > 59 || second > 59 || offsetMinutes === null) return null;

  // Date.UTC silently turns 31 February into 3 March, so check that the day survived.
  const localMs = Date.UTC(year, month, day, hour, minute, second);
  if (new Date(localMs).getUTCDate() !== day) return null;
  return { utcMs: localMs - offsetMinutes * 60_000, offsetMinutes };
}
