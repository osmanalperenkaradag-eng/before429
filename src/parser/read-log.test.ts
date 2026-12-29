import { expect, test } from 'vitest';
import { GzipError, readLog } from './read-log.ts';

const line = (client: string, second: string, tail = '') =>
  `${client} - - [10/Oct/2000:13:55:${second} +0200] "GET / HTTP/1.1" 200 5${tail}`;

const MIXED = [
  line('10.0.0.1', '02', ' "-" "Ünicode 🙂 agent"'),
  line('10.0.0.2', '05', ' "-" "curl/8"'),
  'broken',
  '',
  line('10.0.0.1', '01', ' "-" "other"'),
  '10.0.0.2 - - [10/Oct/2000:13:55:06 +0200] "GET /x HTTP/1.1" 404 5 "-" "curl/8"',
].join('\r\n');

const read = (text: string, sliceSize?: number) => readLog(new Blob([text]), { sliceSize });

test('groups requests by client, each group in time order', async () => {
  const { requests, clients } = await read(MIXED);
  const at = (second: number) => Date.UTC(2000, 9, 10, 11, 55, second);
  expect(clients.map((c) => c.name)).toEqual(['10.0.0.1', '10.0.0.2']);
  expect([...requests.starts]).toEqual([0, 2, 4]);
  expect([...requests.times]).toEqual([at(1), at(2), at(5), at(6)]);
});

test('keeps a small summary per client', async () => {
  const { clients } = await read(MIXED);
  expect(clients[0]).toEqual({ name: '10.0.0.1', requests: 2, errors4xx: 0, userAgents: ['Ünicode 🙂 agent', 'other'] });
  expect(clients[1]).toEqual({ name: '10.0.0.2', requests: 2, errors4xx: 1, userAgents: ['curl/8'] });
});

test('counts and shows bad lines, blank lines and lines that go back in time', async () => {
  const { summary } = await read(MIXED);
  expect(summary).toMatchObject({
    totalLines: 6,
    requests: 4,
    badLines: 1,
    blankLines: 1,
    backwardsLines: 1,
    offsetMinutes: 120,
    hasUserAgents: true,
  });
  expect(summary.badSamples).toEqual([
    { lineNumber: 3, text: 'broken', reason: 'Does not match Common Log Format or combined' },
  ]);
});

test.each([1, 7])('slices of %i byte(s) give the same result as the whole file', async (sliceSize) => {
  expect(await read(MIXED, sliceSize)).toEqual(await read(MIXED));
});

test('a final newline does not add a blank line', async () => {
  const { summary } = await read(`${line('a', '01')}\n`);
  expect(summary).toMatchObject({ totalLines: 1, blankLines: 0, requests: 1 });
});

test('keeps only the first 20 bad lines and shortens long ones', async () => {
  const { summary } = await read(Array(25).fill('x'.repeat(1000)).join('\n'));
  expect(summary.badLines).toBe(25);
  expect(summary.badSamples).toHaveLength(20);
  expect(summary.badSamples[0].text).toHaveLength(301); // 300 characters and "…"
});

test('an empty file has no requests', async () => {
  const { summary, clients } = await read('');
  expect(summary).toMatchObject({ totalLines: 0, requests: 0, badLines: 0 });
  expect(clients).toEqual([]);
});

test('more requests than the starting capacity are all kept', async () => {
  const { requests } = await read(Array(3000).fill(line('a', '01')).join('\n'));
  expect(requests.times).toHaveLength(3000);
});

test('refuses damaged gzip', async () => {
  await expect(readLog(new Blob([new Uint8Array([0x1f, 0x8b, 8, 0])]))).rejects.toThrow(GzipError);
});

test('reports progress up to the file size', async () => {
  const seen: number[] = [];
  await readLog(new Blob([MIXED]), { sliceSize: 100, onProgress: (bytes) => seen.push(bytes) });
  expect(seen.at(-1)).toBe(new Blob([MIXED]).size);
  expect(seen.length).toBeGreaterThan(1);
});

const precise = (client: string, msec: string) => line(client, '02', ` "-" "curl/8" msec=${msec} request_time=0.000`);

test('a log with milliseconds in every line keeps them', async () => {
  const { requests, summary } = await read([precise('a', '971178902.250'), precise('a', '971178902.125')].join('\n'));
  expect([...requests.times]).toEqual([971178902125, 971178902250]);
  expect(summary).toMatchObject({ requests: 2, millisecondLines: 2, firstMs: 971178902125, lastMs: 971178902250 });
});

test('a log with milliseconds in some lines is treated as whole seconds throughout', async () => {
  // Otherwise "evenly spread" would add its guess on top of a time that is already exact.
  const { requests, summary } = await read([precise('a', '971178902.250'), line('a', '02', ' "-" "curl/8"')].join('\n'));
  expect([...requests.times]).toEqual([971178902000, 971178902000]);
  expect(summary).toMatchObject({ requests: 2, millisecondLines: 1, firstMs: 971178902000, lastMs: 971178902000 });
});

const COMBINED_TAIL = ' "-" "curl/8"';
const FORWARDED = [
  line('10.0.0.1', '01', `${COMBINED_TAIL} "9.9.9.9, 203.0.113.5"`),
  line('10.0.0.1', '02', `${COMBINED_TAIL} "203.0.113.6"`),
  line('10.0.0.1', '03', `${COMBINED_TAIL} "-"`),
].join('\n');

test('X-Forwarded-For is offered with an example, but not used without being asked', async () => {
  const { clients, summary } = await read(FORWARDED);
  expect(clients.map((c) => c.name)).toEqual(['10.0.0.1']);
  expect(summary).toMatchObject({ forwardedForExample: '9.9.9.9, 203.0.113.5', forwardedForLines: 2, clientFallbacks: 0 });
});

test('a last field without addresses is not offered', async () => {
  const { summary } = await read(line('a', '01', `${COMBINED_TAIL} "gzip"`));
  expect(summary).toMatchObject({ forwardedForExample: null, forwardedForLines: 0 });
});

test('the client is taken from X-Forwarded-For, and lines without one use the first field and are counted', async () => {
  const from = (trustedProxies: number) => readLog(new Blob([FORWARDED]), { clientSource: { kind: 'forwarded-for', trustedProxies } });
  const one = await from(1);
  expect(one.clients.map((c) => c.name)).toEqual(['203.0.113.5', '203.0.113.6', '10.0.0.1']);
  expect(one.summary.clientFallbacks).toBe(1);
  const two = await from(2);
  expect(two.clients.map((c) => c.name)).toEqual(['9.9.9.9', '10.0.0.1']);
  expect(two.summary.clientFallbacks).toBe(2);
});

test('the summary counts the lines of each format', async () => {
  const text = [line('a', '01'), line('a', '01', COMBINED_TAIL), line('example.com:80 1.2.3.4', '01', COMBINED_TAIL), 'broken'].join('\n');
  expect((await read(text)).summary.formats).toEqual({ common: 1, combined: 1, vhost_combined: 1 });
});

test('a file with several formats is read line by line, and each is counted', async () => {
  const caddy = '{"ts":971178902.25,"request":{"client_ip":"1.1.1.1","uri":"/"},"duration":0,"status":200}';
  const nginx = '{"remote_addr":"2.2.2.2","msec":971178902.125,"request_time":0,"request":"GET / HTTP/1.1","status":200}';
  const { summary, clients } = await read([caddy, nginx, line('a', '02'), '{"level":"info","ts":1,"msg":"x"}'].join('\n'));
  expect(summary.formats).toEqual({ caddy_json: 1, nginx_json: 1, common: 1 });
  expect(summary).toMatchObject({ badLines: 1, millisecondLines: 2, firstMs: 971178902000 });
  expect(clients.map((c) => c.name)).toEqual(['1.1.1.1', '2.2.2.2', 'a']);
});

test('connections of one address from several ports are one client', async () => {
  const { clients } = await read([line('203.0.113.9:5000', '01'), line('203.0.113.9:5001', '01')].join('\n'));
  expect(clients.map(({ name, requests }) => [name, requests])).toEqual([['203.0.113.9', 2]]);
});
