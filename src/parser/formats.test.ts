import { expect, test } from 'vitest';
import { parseLine } from './parse-line.ts';
import { NGINX_JSON_FORMAT } from './log-format.ts';

const NGINX = {
  remote_addr: '1.2.3.4', time_iso8601: '2026-03-10T08:00:01+03:00', msec: 1773118801.05, request_time: 0.12,
  request: 'GET /api/x?y=1 HTTP/1.1', status: '404', http_user_agent: 'curl/8', http_x_forwarded_for: '9.9.9.9',
};
const CADDY = {
  level: 'info', ts: 1646861401.5241024, logger: 'http.log.access', msg: 'handled request',
  request: { remote_ip: '127.0.0.1', remote_port: '41342', client_ip: '203.0.113.7', proto: 'HTTP/2.0', method: 'GET', host: 'localhost', uri: '/api/x?y=1', headers: { 'User-Agent': ['curl/7.82.0'] } },
  bytes_read: 0, user_id: '', duration: 0.000929675, size: 10900, status: 200,
};
// From the AWS documentation, with a query added to the URL.
const ALB =
  'http 2018-07-02T22:23:00.186641Z app/my-loadbalancer/50dc6c495c0c9188 192.168.131.39:2817 10.0.0.1:80 0.000 0.001 0.000 200 200 34 366 ' +
  '"GET http://www.example.com:80/api/x?y=1 HTTP/1.1" "curl/7.46.0" - - arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/my-targets/73e2d6bc24d8a067 ' +
  '"Root=1-58337262-36d228ad5d99923122bbe354" "-" "-" 0 2018-07-02T22:22:48.364000Z "forward" "-" "-" "10.0.0.1:80" "200" "-" "-"';

const json = (value: object) => parseLine(JSON.stringify(value));
const without = (value: Record<string, unknown>, ...fields: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key)));

test('nginx JSON: arrival is msec minus request_time', () => {
  expect(json(NGINX)).toEqual({
    ok: true, format: 'nginx_json', client: '1.2.3.4', timeMs: 1773118800930, hasMilliseconds: true, offsetMinutes: 180,
    status: 404, path: '/api/x', userAgent: 'curl/8', forwardedFor: '9.9.9.9',
  });
});

test('nginx JSON: numbers may be quoted, and request_uri may replace request', () => {
  const line = { ...without(NGINX, 'request'), msec: '1773118801.050', request_time: '0.120', request_uri: '/%61pi/x' };
  expect(json(line)).toMatchObject({ ok: true, timeMs: 1773118800930, path: '/api/x' });
});

test.each<[string, object, number, number]>([
  ['time_iso8601', without(NGINX, 'msec', 'request_time'), 1773118801000, 180],
  ['time_local', { ...without(NGINX, 'msec', 'request_time', 'time_iso8601'), time_local: '10/Mar/2026:08:00:01 +0300' }, 1773118801000, 180],
  ['msec without request_time, which is when the request ended', without(NGINX, 'request_time', 'time_iso8601'), 1773118801000, 0],
])('nginx JSON: whole seconds from %s', (_name, line, timeMs, offsetMinutes) => {
  expect(json(line)).toMatchObject({ ok: true, timeMs, offsetMinutes, hasMilliseconds: false });
});

test.each<[string, object, string]>([
  ['no client', without(NGINX, 'remote_addr'), 'remote_addr'],
  ['no status', without(NGINX, 'status'), 'status'],
  ['no time', without(NGINX, 'msec', 'time_iso8601'), 'time_iso8601'],
  ['impossible date', { ...without(NGINX, 'msec'), time_iso8601: '2026-02-31T08:00:01+03:00' }, 'Impossible or unreadable date'],
  ['msec in milliseconds', { ...NGINX, msec: 1773118801050 }, 'msec'],
  ['a request that took years', { ...NGINX, request_time: 1773118801 }, 'request_time'],
  ['request_time is text', { ...NGINX, request_time: 'fast' }, 'request_time'],
  ['other field names', { ip: '1.2.3.4', time: '2026-03-10T08:00:01Z', status: 200 }, 'remote_addr'],
])('nginx JSON is refused with a reason: %s', (_name, line, reason) => {
  expect(json(line)).toEqual({ ok: false, reason: expect.stringContaining(reason) });
});

test('Caddy JSON: arrival is ts minus duration, the client is client_ip', () => {
  expect(json(CADDY)).toEqual({
    ok: true, format: 'caddy_json', client: '203.0.113.7', timeMs: 1646861401523, hasMilliseconds: true, offsetMinutes: 0,
    status: 200, path: '/api/x', userAgent: 'curl/7.82.0', forwardedFor: null,
  });
});

test('Caddy JSON: remote_ip if there is no client_ip, and status 0 is a request', () => {
  const request = without(CADDY.request, 'client_ip', 'headers');
  expect(json({ ...CADDY, request, status: 0 })).toMatchObject({ ok: true, client: '127.0.0.1', status: 0, userAgent: null });
});

test.each<[string, object, string]>([
  ['a start-up message', { level: 'info', ts: 1646861401.5, msg: 'serving initial configuration' }, 'Caddy message'],
  ['a TLS message', { level: 'info', ts: 1646861401.5, logger: 'tls.obtain', msg: 'x', identifier: 'example.com' }, 'Caddy message'],
  ['no duration', without(CADDY, 'duration'), 'duration'],
  ['no status', without(CADDY, 'status'), 'status'],
  ['no client', { ...CADDY, request: without(CADDY.request, 'client_ip', 'remote_ip') }, 'client_ip'],
  ['time as text', { ...CADDY, ts: '2022/03/09 21:30:01' }, 'ts'],
  ['time in milliseconds', { ...CADDY, ts: 1646861401524.1 }, 'ts'],
  ['time in nanoseconds', { ...CADDY, ts: 1646861401524102400 }, 'ts'],
  ['duration as text', { ...CADDY, duration: '929.675µs' }, 'duration'],
  ['duration in nanoseconds', { ...CADDY, duration: 929675 }, 'duration'],
])('Caddy JSON is refused with a reason: %s', (_name, line, reason) => {
  expect(json(line)).toEqual({ ok: false, reason: expect.stringContaining(reason) });
});

test.each(['{', '{"remote_addr":"1.2.3.4"', '{"a":1}x'])('broken JSON: %s', (line) => {
  expect(parseLine(line)).toEqual({ ok: false, reason: expect.stringContaining('JSON') });
});

test('AWS ALB: arrival is request_creation_time, not the time field', () => {
  expect(parseLine(ALB)).toEqual({
    ok: true, format: 'aws_alb', client: '192.168.131.39', timeMs: Date.UTC(2018, 6, 2, 22, 22, 48, 364), hasMilliseconds: true, offsetMinutes: 0,
    status: 200, path: '/api/x', userAgent: 'curl/7.46.0', forwardedFor: null,
  });
});

test.each([
  ['IPv6 client', ALB.replace('192.168.131.39:2817', '2001:db8::1:2817'), { client: '2001:db8::1' }],
  ['no answer from a target', ALB.replace('10.0.0.1:80 0.000 0.001 0.000 200 200', '- -1 -1 -1 503 -'), { status: 503 }],
  ['HTTP/2', ALB.replace(/^http/, 'h2'), {}],
  ['WebSocket', ALB.replace(/^http/, 'wss'), {}],
  ['a line that ends after field 22', ALB.slice(0, ALB.indexOf(' "forward"')), {}],
  ['a request that could not be read', ALB.replace(/"GET [^"]*"/, '"- http://www.example.com:80- "'), { path: null }],
])('AWS ALB: %s', (_name, line, expected) => {
  expect(parseLine(line)).toMatchObject({ ok: true, format: 'aws_alb', ...expected });
});

test.each([
  ['no field 22', ALB.slice(0, ALB.indexOf(' 0 2018')), 'request_creation_time'],
  ['cut in the middle', ALB.slice(0, 200), 'AWS ALB'],
  ['impossible date', ALB.replace('2018-07-02T22:22', '2018-02-30T22:22'), 'Impossible or unreadable date'],
])('AWS ALB is refused with a reason: %s', (_name, line, reason) => {
  expect(parseLine(line)).toEqual({ ok: false, reason: expect.stringContaining(reason) });
});

test('a line written with the JSON format shown to users is read with milliseconds', () => {
  const values: Record<string, string> = {
    remote_addr: '1.2.3.4', time_iso8601: '2026-03-10T08:00:01+03:00', msec: '1773118801.050', request_time: '0.120',
    request: 'GET /\\"x HTTP/1.1', status: '200', http_user_agent: 'curl/8', http_x_forwarded_for: '',
  };
  const format = [...NGINX_JSON_FORMAT.matchAll(/'([^']*)'/g)].map((piece) => piece[1]).join('');
  const line = format.replace(/\$(\w+)/g, (_all, name: string) => values[name]);
  expect(parseLine(line)).toMatchObject({ ok: true, client: '1.2.3.4', timeMs: 1773118800930, path: '/"x', hasMilliseconds: true });
});
