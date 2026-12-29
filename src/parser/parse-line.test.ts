import { expect, test } from 'vitest';
import { parseLine } from './parse-line.ts';

const CLF = '127.0.0.1 - frank [10/Oct/2000:13:55:36 -0700] "GET /a.gif HTTP/1.0" 200 2326';
const COMBINED = `${CLF} "http://example.com/" "Mozilla/4.08 [en]"`;

test('reads a Common Log Format line', () => {
  expect(parseLine(CLF)).toEqual({
    ok: true,
    client: '127.0.0.1',
    timeMs: Date.UTC(2000, 9, 10, 20, 55, 36),
    offsetMinutes: -420,
    status: 200,
    path: '/a.gif',
    userAgent: null,
    hasMilliseconds: false,
    format: 'common',
    forwardedFor: null,
  });
});

test('reads a combined line', () => {
  expect(parseLine(COMBINED)).toMatchObject({ ok: true, client: '127.0.0.1', userAgent: 'Mozilla/4.08 [en]' });
});

test('ignores fields after the user agent', () => {
  expect(parseLine(`${COMBINED} 0.003 "10.0.0.1"`)).toMatchObject({ ok: true, userAgent: 'Mozilla/4.08 [en]' });
});

test.each([
  ['IPv6 client', '2001:db8::1 - - [10/Oct/2000:13:55:36 -0700] "GET / HTTP/1.1" 200 5'],
  ['host name client', 'host.example.com - - [10/Oct/2000:13:55:36 -0700] "GET / HTTP/1.1" 200 5'],
  ['missing size', '1.2.3.4 - - [10/Oct/2000:13:55:36 -0700] "GET / HTTP/1.1" 304 -'],
  ['empty request', '1.2.3.4 - - [10/Oct/2000:13:55:36 -0700] "" 400 0 "-" "-"'],
  ['user name with a space', '1.2.3.4 - Ada L [10/Oct/2000:13:55:36 -0700] "GET / HTTP/1.1" 200 5'],
  ['escaped quote', '1.2.3.4 - - [10/Oct/2000:13:55:36 -0700] "GET /\\"x HTTP/1.1" 200 5 "-" "a \\"b\\" c"'],
  ['nginx hex escape', '1.2.3.4 - - [10/Oct/2000:13:55:36 -0700] "\\x16\\x03\\x01" 400 5 "-" "-"'],
])('accepts: %s', (_name, line) => {
  expect(parseLine(line).ok).toBe(true);
});

test('names an impossible date as the reason', () => {
  const line = '1.2.3.4 - - [31/Feb/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 5';
  expect(parseLine(line)).toEqual({ ok: false, reason: 'Impossible or unreadable date: 31/Feb/2026:10:00:00 +0000' });
});

test.each([
  ['text', 'hello world'],
  ['cut in the user agent', COMBINED.slice(0, -5)],
  ['raw quote inside the user agent', `${CLF} "-" "bad "quote"`],
])('refuses: %s', (_name, line) => {
  expect(parseLine(line)).toEqual({ ok: false, reason: 'Does not match Common Log Format or combined' });
});

test('refuses a JSON log with unknown field names, and names the missing one', () => {
  expect(parseLine('{"ip":"1.2.3.4"}')).toEqual({ ok: false, reason: 'JSON line without the field remote_addr' });
});

const PRECISE_COMBINED = '1.2.3.4 - - [10/Oct/2000:13:55:36 +0000] "GET / HTTP/1.1" 200 5 "-" "curl/8"';

test('msec minus request_time gives the arrival in milliseconds', () => {
  const parsed = parseLine(`${PRECISE_COMBINED} msec=971186136.050 request_time=0.120`);
  // The request arrived in the second before the one in the brackets.
  expect(parsed).toMatchObject({ ok: true, timeMs: Date.UTC(2000, 9, 10, 13, 55, 35, 930), hasMilliseconds: true });
});

test('fields after the two timing fields are ignored', () => {
  const parsed = parseLine(`${PRECISE_COMBINED} msec=971186136.050 request_time=0.000 "extra"`);
  expect(parsed).toMatchObject({ timeMs: Date.UTC(2000, 9, 10, 13, 55, 36, 50), hasMilliseconds: true });
});

test.each([
  ['no timing fields', ''],
  ['msec alone, which is when the request finished', ' msec=971186136.050'],
  ['a different order', ' request_time=0.120 msec=971186136.050'],
  ['whole seconds only', ' msec=971186136 request_time=0'],
  ['inside a quoted field', ' "msec=971186136.050 request_time=0.120"'],
])('falls back to the whole second: %s', (_name, tail) => {
  expect(parseLine(PRECISE_COMBINED + tail)).toMatchObject({
    ok: true, timeMs: Date.UTC(2000, 9, 10, 13, 55, 36), hasMilliseconds: false,
  });
});

const REST = '[10/Oct/2000:13:55:36 -0700] "GET / HTTP/1.1" 200 5';

test.each([
  ['vhost_combined', `example.com:443 203.0.113.9 - - ${REST} "-" "curl/8"`, '203.0.113.9'],
  ['vhost_combined with a user', `example.com:80 203.0.113.9 - Ada L ${REST} "-" "curl/8"`, '203.0.113.9'],
  ['vhost_combined with IPv6 on both sides', `[2001:db8::5]:443 2001:db8::1 - - ${REST} "-" "curl/8"`, '2001:db8::1'],
])('the client is not the site name: %s', (_name, line, client) => {
  expect(parseLine(line)).toMatchObject({ ok: true, client, format: 'vhost_combined', userAgent: 'curl/8' });
});

test.each([
  ['IPv6 client', `2001:db8::1 - - ${REST}`, '2001:db8::1'],
  ['IPv6 client with identd name', `2001:db8::1 ident user ${REST}`, '2001:db8::1'],
  ['user name with a space', `1.2.3.4 - Ada L ${REST}`, '1.2.3.4'],
  ['client written with a port', `1.2.3.4:5678 - - ${REST}`, '1.2.3.4'],
  ['client with a port and a user name with a space', `1.2.3.4:5678 - Ada L ${REST}`, '1.2.3.4'],
  ['client with a port and an identd name', `1.2.3.4:5678 ident ada ${REST}`, '1.2.3.4'],
])('the first field stays the client: %s', (_name, line, client) => {
  expect(parseLine(line)).toMatchObject({ ok: true, client, format: 'common' });
});

test.each([
  ['after combined', `${COMBINED} "203.0.113.5, 10.0.0.1"`, '203.0.113.5, 10.0.0.1'],
  ['after the timing fields', `${PRECISE_COMBINED} msec=971186136.050 request_time=0.120 "203.0.113.5"`, '203.0.113.5'],
  ['after another field', `${COMBINED} 0.003 "-"`, '-'],
])('the last quoted field may be X-Forwarded-For: %s', (_name, line, forwardedFor) => {
  expect(parseLine(line)).toMatchObject({ ok: true, client: expect.stringMatching(/^1/), forwardedFor });
});

test('the user agent is never taken for X-Forwarded-For', () => {
  expect(parseLine(`${CLF} "-" "203.0.113.5"`)).toMatchObject({ forwardedFor: null, format: 'combined' });
});

test.each([
  ['site without a port', `example.com 203.0.113.9 - - ${REST} "-" "curl/8"`, '203.0.113.9'],
  ['site without a port, with a user', `example.com 203.0.113.9 - ada ${REST} "-" "curl/8"`, '203.0.113.9'],
  ['site without a port, IPv6 client', `example.com 2001:db8::1 - - ${REST} "-" "curl/8"`, '2001:db8::1'],
  ['site without a port, client is a host name', `example.com host.example.net - - ${REST} "-" "curl/8"`, 'host.example.net'],
  ['site is the "_" of a default server', `_ 203.0.113.9 - - ${REST} "-" "curl/8"`, '203.0.113.9'],
  ['site and client both with a port', `example.com:443 203.0.113.9:5000 - - ${REST} "-" "curl/8"`, '203.0.113.9'],
])('the site in front is not the client: %s', (_name, line, client) => {
  expect(parseLine(line)).toMatchObject({ ok: true, client, format: 'vhost_combined' });
});

test.each([
  ['IPv4', '203.0.113.9:5000', '203.0.113.9'],
  ['IPv6 in brackets', '[2001:db8::1]:5000', '2001:db8::1'],
  ['IPv6 without a port stays as it is', '2001:db8::1', '2001:db8::1'],
  ['IPv6 that ends in digits stays as it is', '2001:db8::1:5000', '2001:db8::1:5000'],
  ['host name stays as it is', 'host.example.com', 'host.example.com'],
])('the port is not part of the client: %s', (_name, field, client) => {
  expect(parseLine(`${field} - - ${REST} "-" "curl/8"`)).toMatchObject({ ok: true, client, format: 'combined' });
  expect(parseLine(JSON.stringify({ remote_addr: field, msec: 1773118801.05, request_time: 0, status: 200 }))).toMatchObject({ ok: true, client });
});

test.each([
  ['identd name', `203.0.113.9 ident ada ${REST}`, '203.0.113.9'],
  ['identd name of a host', `host.example.com ident ada ${REST}`, 'host.example.com'],
  ['identd name and a user with a space', `host.example.com ident Ada L ${REST}`, 'host.example.com'],
  ['site after the client', `203.0.113.9 example.com - - ${REST}`, '203.0.113.9'],
])('the first field is still the client: %s', (_name, line, client) => {
  expect(parseLine(line)).toMatchObject({ ok: true, client, format: 'common' });
});

test('two addresses in front are refused, because either could be the client', () => {
  const line = `10.0.0.1 203.0.113.9 - - ${REST} "-" "curl/8"`;
  expect(parseLine(line)).toEqual({ ok: false, reason: expect.stringContaining('Two addresses') });
});
