export type LogFormat = 'common' | 'combined' | 'vhost_combined' | 'nginx_json' | 'caddy_json' | 'aws_alb';

export interface LoggedRequest {
  ok: true;
  format: LogFormat;
  /** The address field. X-Forwarded-For is kept apart, because the user decides about it. */
  client: string;
  /** Arrival in milliseconds if the line has it, otherwise the whole second that was logged. */
  timeMs: number;
  hasMilliseconds: boolean;
  offsetMinutes: number;
  status: number;
  /** Cleaned like nginx does it. Null if the request has no readable path. */
  path: string | null;
  /** null if the line does not record it. */
  userAgent: string | null;
  /** What may be X-Forwarded-For. In a text log this is the last quoted field after the user agent. */
  forwardedFor: string | null;
}

export type ParsedLine = LoggedRequest | { ok: false; reason: string };

export const badLine = (reason: string): ParsedLine => ({ ok: false, reason });
export const badDate = (text: string): ParsedLine => badLine(`Impossible or unreadable date: ${text}`);

/** The inside of a quoted field: no raw quote, but \" and other escapes are fine. */
export const QUOTED = String.raw`"([^"\\]*(?:\\.[^"\\]*)*)"`;
