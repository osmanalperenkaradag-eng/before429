import { withoutPort } from './address.ts';
import { cleanPath, pathFromRequest } from './clean-path.ts';
import { badDate, badLine, type ParsedLine } from './parsed-line.ts';
import { parseIsoTimestamp, parseTimestamp } from './timestamp.ts';

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const isMissing = (value: unknown) => value === undefined || value === null || value === '';

export function parseJsonLine(line: string): ParsedLine {
  let fields: unknown;
  try {
    fields = JSON.parse(line);
  } catch {
    return badLine('Starts like JSON but is not complete, valid JSON');
  }
  if (!isObject(fields)) return badLine('Not a JSON object');
  // In Caddy's log "request" is an object. In an nginx log it is the text $request.
  if (isObject(fields.request)) return parseCaddy(fields, fields.request);
  if ('level' in fields && 'ts' in fields && 'msg' in fields) return badLine('Caddy message, not an access log entry');
  return parseNginx(fields);
}

/** nginx has no JSON format of its own. The field names must be nginx's variable names. */
function parseNginx(fields: Fields): ParsedLine {
  const client = textOf(fields.remote_addr);
  if (client === null) return badLine('JSON line without the field remote_addr');
  const status = readStatus(fields.status);
  if (status === null) return badLine('JSON line without a readable field status');

  const time = readNginxTime(fields);
  if ('ok' in time) return time;

  const request = textOf(fields.request);
  const uri = textOf(fields.request_uri);
  return {
    ok: true,
    format: 'nginx_json',
    client: withoutPort(client),
    ...time,
    status,
    path: request !== null ? pathFromRequest(request) : uri !== null ? cleanPath(uri) : null,
    userAgent: textOf(fields.http_user_agent),
    forwardedFor: textOf(fields.http_x_forwarded_for),
  };
}

interface ArrivalTime {
  timeMs: number;
  hasMilliseconds: boolean;
  offsetMinutes: number;
}

function readNginxTime({ msec, request_time, time_iso8601, time_local }: Fields): ArrivalTime | ParsedLine {
  const dateText = textOf(time_iso8601) ?? textOf(time_local);
  const date = dateText === null ? null : (parseIsoTimestamp(dateText) ?? parseTimestamp(dateText));
  if (dateText !== null && date === null) return badDate(dateText);
  const offsetMinutes = date?.offsetMinutes ?? 0;

  if (isMissing(msec)) {
    if (date === null) return badLine('JSON line without a time: msec, time_iso8601 or time_local');
    return { timeMs: wholeSecond(date.utcMs), hasMilliseconds: false, offsetMinutes };
  }
  const endMs = readTime(msec);
  if (endMs === null) return badLine('The field msec is not a time in seconds, as nginx writes $msec');
  // $msec is when the line was written. Without $request_time the arrival is only roughly known.
  if (isMissing(request_time)) return { timeMs: wholeSecond(endMs), hasMilliseconds: false, offsetMinutes };
  const durationMs = readDuration(request_time);
  if (durationMs === null) return badLine('The field request_time is not a duration in seconds, as nginx writes $request_time');
  return { timeMs: Math.round(endMs - durationMs), hasMilliseconds: true, offsetMinutes };
}

/** Caddy's own access log, with its default formats for time and duration. */
function parseCaddy(fields: Fields, request: Fields): ParsedLine {
  // client_ip already respects the trusted_proxies setting in Caddy.
  const client = textOf(request.client_ip) ?? textOf(request.remote_ip);
  if (client === null) return badLine('Caddy line without request.client_ip or request.remote_ip');
  const status = readStatus(fields.status);
  if (status === null) return badLine('Caddy line without a readable field status');
  const endMs = readTime(fields.ts);
  if (typeof fields.ts !== 'number' || endMs === null) return badLine('The field ts is not a number of seconds, which is Caddy’s default time_format');
  const durationMs = readDuration(fields.duration);
  if (typeof fields.duration !== 'number' || durationMs === null) {
    return badLine('The field duration is missing or not a number of seconds, which is Caddy’s default duration_format');
  }

  const uri = textOf(request.uri);
  const userAgents = isObject(request.headers) ? request.headers['User-Agent'] : undefined;
  return {
    ok: true,
    format: 'caddy_json',
    client,
    // Caddy writes the entry after the request was handled. Minus the duration gives the arrival.
    timeMs: Math.round(endMs - durationMs),
    hasMilliseconds: true,
    offsetMinutes: 0,
    status,
    path: uri === null ? null : cleanPath(uri),
    userAgent: Array.isArray(userAgents) ? textOf(userAgents[0]) : null,
    forwardedFor: null,
  };
}

const wholeSecond = (ms: number) => Math.floor(ms / 1000) * 1000;

function readStatus(value: unknown): number | null {
  return /^\d{1,3}$/.test(String(value)) ? Number(value) : null;
}

const EARLIEST_MS = Date.UTC(1990, 0);
const LATEST_MS = Date.UTC(2100, 0);
const LONGEST_REQUEST_MS = 24 * 3_600_000;

/** Seconds since 1970 to milliseconds. A year outside 1990 to 2100 means that the unit is another one. */
function readTime(value: unknown): number | null {
  const ms = secondsToMs(value);
  return ms !== null && ms >= EARLIEST_MS && ms < LATEST_MS ? ms : null;
}

/** Seconds to milliseconds. More than a day means that the unit is another one. */
function readDuration(value: unknown): number | null {
  const ms = secondsToMs(value);
  return ms !== null && ms <= LONGEST_REQUEST_MS ? ms : null;
}

/** Accepts a number, also as text. */
function secondsToMs(value: unknown): number | null {
  const isNumber = typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value));
  return isNumber && Number(value) >= 0 ? Number(value) * 1000 : null;
}
