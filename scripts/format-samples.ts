// Lines for the browser check: for every log format some good ones, and broken ones with
// a part of the reason that the page must show. All addresses are reserved for documentation.

interface FormatSample {
  /** As the page calls it. */
  name: string;
  good: string[];
  broken: [line: string, reason: string][];
}

const seconds = [0, 1, 2];
const text = (client: string, s: number, tail = '') => `${client} - - [10/Mar/2026:08:00:0${s} +0000] "GET /api/${s} HTTP/1.1" 200 5${tail}`;
const nginx = (s: number, change: object = {}) =>
  JSON.stringify({ remote_addr: '192.0.2.1', msec: 1773129600.25 + s, request_time: 0.05, request: `GET /api/${s} HTTP/1.1`, status: '200', ...change });
const caddy = (s: number, change: object = {}) =>
  JSON.stringify({ level: 'info', ts: 1773129600.25 + s, msg: 'handled request', request: { client_ip: '192.0.2.1', uri: `/api/${s}` }, duration: 0.05, status: 200, ...change });
const alb = (s: number) =>
  `https 2026-03-10T08:00:0${s}.300000Z app/lb/1 192.0.2.1:2817 10.0.0.1:80 0.000 0.001 0.000 200 200 34 366 "GET https://example.com:443/api/${s} HTTP/2.0" "curl/8" ECDHE TLSv1.2 arn:aws:x "Root=1" "example.com" "arn:aws:y" 0 2026-03-10T08:00:0${s}.250000Z "forward" "-" "-"`;

export const FORMAT_SAMPLES: FormatSample[] = [
  {
    name: 'Common Log Format',
    good: seconds.map((s) => text('192.0.2.1', s)),
    broken: [
      [text('192.0.2.1', 1).slice(0, 40), 'Does not match'],
      [text('192.0.2.1', 1).replace('10/Mar', '31/Feb'), 'Impossible or unreadable date'],
    ],
  },
  {
    name: 'combined',
    good: seconds.map((s) => text('192.0.2.1', s, ' "-" "curl/8"')),
    broken: [[text('192.0.2.1', 1, ' "-" "curl'), 'Does not match']],
  },
  {
    name: 'Apache vhost_combined',
    good: seconds.map((s) => text('example.com:443 192.0.2.1', s, ' "-" "curl/8"')),
    broken: [[text('example.com:443 192.0.2.1', 1, ' "-" "curl'), 'Does not match']],
  },
  {
    name: 'nginx JSON',
    good: seconds.map((s) => nginx(s)),
    broken: [
      [nginx(1).slice(0, 50), 'not complete, valid JSON'],
      [nginx(1, { remote_addr: undefined }), 'without the field remote_addr'],
      [nginx(1, { msec: 1773129600250 }), 'msec is not a time in seconds'],
    ],
  },
  {
    name: 'Caddy JSON',
    good: seconds.map((s) => caddy(s)),
    broken: [
      ['{"level":"info","ts":1773129600.1,"msg":"serving initial configuration"}', 'Caddy message'],
      [caddy(1, { ts: '2026/03/10 08:00:00' }), 'ts is not a number of seconds'],
      [caddy(1, { duration: '50ms' }), 'duration is missing or not a number'],
    ],
  },
  {
    name: 'AWS ALB',
    good: seconds.map(alb),
    broken: [
      [alb(1).slice(0, 90), 'Starts like an AWS ALB line'],
      [alb(1).split(' 0 2026')[0], 'request_creation_time (field 22)'],
    ],
  },
];
