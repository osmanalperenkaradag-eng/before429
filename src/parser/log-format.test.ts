import { expect, test } from 'vitest';
import { NGINX_LOG_FORMAT } from './log-format.ts';
import { parseLine } from './parse-line.ts';

test('a line written with the format shown to users is read with milliseconds', () => {
  const values: Record<string, string> = {
    remote_addr: '1.2.3.4', remote_user: '-', time_local: '10/Oct/2000:13:55:36 +0000', request: 'GET / HTTP/1.1',
    status: '200', body_bytes_sent: '5', http_referer: '-', http_user_agent: 'curl/8', msec: '971186136.050', request_time: '0.120',
  };
  // nginx joins the quoted pieces of log_format into one line.
  const format = [...NGINX_LOG_FORMAT.matchAll(/'([^']*)'/g)].map((piece) => piece[1]).join('');
  const line = format.replace(/\$(\w+)/g, (_all, name: string) => values[name]);
  expect(parseLine(line)).toMatchObject({ ok: true, client: '1.2.3.4', userAgent: 'curl/8', timeMs: 971186135930, hasMilliseconds: true });
});
